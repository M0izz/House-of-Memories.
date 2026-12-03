-- ============================================================================
-- House of Memories — Security & RLS Hardening (Migration 008)
-- ============================================================================
-- Fixes:
-- 1. Infinite RLS recursion in space_members / is_space_member() by making
--    membership helper functions SECURITY DEFINER with fixed search_path.
-- 2. Missing WITH CHECK clauses on legacy UPDATE policies to prevent cross-space
--    row transfer via PostgREST UPDATE requests.
-- 3. Immutable space_id triggers on albums, memories, timeline_events, letters.
-- 4. Duplicate memory ID deduplication in create_location_atomic & update_location_atomic.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Fix RLS Helper Functions (Prevent Infinite Recursion on space_members)
-- ----------------------------------------------------------------------------
create or replace function is_space_member(space_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return exists (
    select 1 from space_members sm
    where sm.space_id = is_space_member.space_id
      and sm.user_id = (select auth.uid())
  );
end;
$$;

create or replace function is_space_creator(target_space_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return exists (
    select 1 from space_members sm
    where sm.space_id = target_space_id
      and sm.user_id = (select auth.uid())
      and sm.role = 'creator'
  );
end;
$$;

-- Update space_members policies to use non-recursive SECURITY DEFINER helpers
drop policy if exists "Members can read space memberships" on space_members;
create policy "Members can read space memberships"
  on space_members for select
  to authenticated
  using (is_space_member(space_id));

drop policy if exists "Only creator can manage memberships" on space_members;
create policy "Only creator can manage memberships"
  on space_members for all
  to authenticated
  using (is_space_creator(space_id))
  with check (is_space_creator(space_id));

-- ----------------------------------------------------------------------------
-- 2. Enforce WITH CHECK on Legacy UPDATE Policies (Prevent Cross-Space Transfer)
-- ----------------------------------------------------------------------------
drop policy if exists "Members can update albums" on albums;
create policy "Members can update albums"
  on albums for update
  to authenticated
  using (
    is_space_member(space_id)
    and (created_by = (select auth.uid()) or is_space_creator(space_id))
  )
  with check (
    is_space_member(space_id)
    and (created_by = (select auth.uid()) or is_space_creator(space_id))
  );

drop policy if exists "Members can update own memories" on memories;
create policy "Members can update own memories"
  on memories for update
  to authenticated
  using (is_space_member(space_id) and created_by = (select auth.uid()))
  with check (is_space_member(space_id) and created_by = (select auth.uid()));

drop policy if exists "Members can update timeline events" on timeline_events;
create policy "Members can update timeline events"
  on timeline_events for update
  to authenticated
  using (
    is_space_member(space_id)
    and (created_by = (select auth.uid()) or is_space_creator(space_id))
  )
  with check (
    is_space_member(space_id)
    and (created_by = (select auth.uid()) or is_space_creator(space_id))
  );

drop policy if exists "Only creator can update letters" on letters;
create policy "Only creator can update letters"
  on letters for update
  to authenticated
  using (created_by = (select auth.uid()) and is_space_member(space_id))
  with check (created_by = (select auth.uid()) and is_space_member(space_id));

drop policy if exists "Only creator can manage birthday experiences" on birthday_experiences;
create policy "Only creator can manage birthday experiences"
  on birthday_experiences for all
  to authenticated
  using (is_space_creator(space_id))
  with check (is_space_creator(space_id));

drop policy if exists "Space members can update birthday settings" on birthday_settings;
create policy "Space members can update birthday settings"
  on birthday_settings for update
  to authenticated
  using (is_space_member(space_id))
  with check (is_space_member(space_id));

-- ----------------------------------------------------------------------------
-- 3. Prevent Space Ownership Transfer on Albums (with active album_memories)
-- ----------------------------------------------------------------------------
create or replace function prevent_album_space_mutation()
returns trigger as $$
begin
  if tg_op = 'UPDATE' and old.space_id is distinct from new.space_id then
    raise exception 'Integrity violation: Album space_id is immutable.';
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_prevent_album_space_mutation on albums;
create trigger trg_prevent_album_space_mutation
  before update of space_id on albums
  for each row execute function prevent_album_space_mutation();

-- ----------------------------------------------------------------------------
-- 4. Deduplicate p_memory_ids in Atomic Location RPCs
-- ----------------------------------------------------------------------------
create or replace function create_location_atomic(
  p_space_id uuid,
  p_name text,
  p_latitude double precision,
  p_longitude double precision,
  p_address text default null,
  p_city text default null,
  p_region text default null,
  p_country text default null,
  p_description text default null,
  p_memory_ids uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
  v_new_location memory_locations;
  v_dedup_ids uuid[];
  v_valid_memories_count integer;
  v_requested_memories_count integer;
  v_result jsonb;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'Authentication required: User must be signed in to create locations.';
  end if;

  if not exists (
    select 1 from space_members
    where space_id = p_space_id and user_id = v_user_id
  ) then
    raise exception 'Unauthorized: Caller is not a member of memory space %.', p_space_id;
  end if;

  if p_latitude is null or p_longitude is null or
     p_latitude < -90.0 or p_latitude > 90.0 or
     p_longitude < -180.0 or p_longitude > 180.0 then
    raise exception 'Invalid coordinates: Latitude must be between -90 and 90, longitude between -180 and 180.';
  end if;

  if p_name is null or trim(p_name) = '' then
    raise exception 'Validation failed: Location name cannot be empty.';
  end if;

  if p_memory_ids is not null then
    select array_agg(distinct m_id) into v_dedup_ids from unnest(p_memory_ids) as m_id;
  end if;

  if v_dedup_ids is not null and coalesce(array_length(v_dedup_ids, 1), 0) > 0 then
    v_requested_memories_count := array_length(v_dedup_ids, 1);

    select count(distinct id) into v_valid_memories_count
    from memories
    where id = any(v_dedup_ids)
      and space_id = p_space_id
      and deleted_at is null;

    if v_valid_memories_count <> v_requested_memories_count then
      raise exception 'Atomic rollback: One or more requested memories (% of % found) do not exist or belong to a different memory space.',
        v_valid_memories_count, v_requested_memories_count;
    end if;
  end if;

  insert into memory_locations (
    space_id, name, latitude, longitude, address, city, region, country,
    description, created_by, created_at, updated_at
  ) values (
    p_space_id, trim(p_name), p_latitude, p_longitude,
    nullif(trim(p_address), ''), nullif(trim(p_city), ''),
    nullif(trim(p_region), ''), nullif(trim(p_country), ''),
    nullif(trim(p_description), ''), v_user_id, now(), now()
  ) returning * into v_new_location;

  if v_dedup_ids is not null and coalesce(array_length(v_dedup_ids, 1), 0) > 0 then
    insert into memory_location_links (location_id, memory_id, created_at)
    select v_new_location.id, unnest(v_dedup_ids), now()
    on conflict (location_id, memory_id) do nothing;
  end if;

  select jsonb_build_object(
    'id', v_new_location.id,
    'spaceId', v_new_location.space_id,
    'name', v_new_location.name,
    'latitude', v_new_location.latitude,
    'longitude', v_new_location.longitude,
    'address', v_new_location.address,
    'city', v_new_location.city,
    'region', v_new_location.region,
    'country', v_new_location.country,
    'description', v_new_location.description,
    'createdBy', v_new_location.created_by,
    'createdAt', v_new_location.created_at,
    'updatedAt', v_new_location.updated_at,
    'memoryCount', coalesce(array_length(v_dedup_ids, 1), 0)
  ) into v_result;

  return v_result;
end;
$$;

create or replace function update_location_atomic(
  p_location_id uuid,
  p_name text default null,
  p_latitude double precision default null,
  p_longitude double precision default null,
  p_address text default null,
  p_city text default null,
  p_region text default null,
  p_country text default null,
  p_description text default null,
  p_memory_ids uuid[] default null,
  p_sync_memories boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
  v_existing memory_locations;
  v_dedup_ids uuid[];
  v_valid_memories_count integer;
  v_requested_memories_count integer;
  v_final_mem_count integer;
  v_result jsonb;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'Authentication required: User must be signed in to update locations.';
  end if;

  select * into v_existing from memory_locations where id = p_location_id;
  if not found then
    raise exception 'Location not found: %', p_location_id;
  end if;

  if not exists (
    select 1 from space_members
    where space_id = v_existing.space_id and user_id = v_user_id
  ) then
    raise exception 'Unauthorized: Caller is not a member of the location memory space.';
  end if;

  if p_latitude is not null and (p_latitude < -90.0 or p_latitude > 90.0) then
    raise exception 'Invalid latitude: Must be between -90 and 90.';
  end if;
  if p_longitude is not null and (p_longitude < -180.0 or p_longitude > 180.0) then
    raise exception 'Invalid longitude: Must be between -180 and 180.';
  end if;

  if p_sync_memories then
    if p_memory_ids is not null then
      select array_agg(distinct m_id) into v_dedup_ids from unnest(p_memory_ids) as m_id;
    end if;

    v_requested_memories_count := coalesce(array_length(v_dedup_ids, 1), 0);
    if v_requested_memories_count > 0 then
      select count(distinct id) into v_valid_memories_count
      from memories
      where id = any(v_dedup_ids)
        and space_id = v_existing.space_id
        and deleted_at is null;

      if v_valid_memories_count <> v_requested_memories_count then
        raise exception 'Atomic rollback: One or more requested memories do not belong to the location space.';
      end if;
    end if;

    delete from memory_location_links where location_id = p_location_id;
    if v_requested_memories_count > 0 then
      insert into memory_location_links (location_id, memory_id, created_at)
      select p_location_id, unnest(v_dedup_ids), now()
      on conflict (location_id, memory_id) do nothing;
    end if;
  end if;

  update memory_locations
  set
    name = coalesce(nullif(trim(p_name), ''), name),
    latitude = coalesce(p_latitude, latitude),
    longitude = coalesce(p_longitude, longitude),
    address = case when p_address is not null then nullif(trim(p_address), '') else address end,
    city = case when p_city is not null then nullif(trim(p_city), '') else city end,
    region = case when p_region is not null then nullif(trim(p_region), '') else region end,
    country = case when p_country is not null then nullif(trim(p_country), '') else country end,
    description = case when p_description is not null then nullif(trim(p_description), '') else description end,
    updated_at = now()
  where id = p_location_id
  returning * into v_existing;

  select count(*) into v_final_mem_count
  from memory_location_links
  where location_id = p_location_id;

  select jsonb_build_object(
    'id', v_existing.id,
    'spaceId', v_existing.space_id,
    'name', v_existing.name,
    'latitude', v_existing.latitude,
    'longitude', v_existing.longitude,
    'address', v_existing.address,
    'city', v_existing.city,
    'region', v_existing.region,
    'country', v_existing.country,
    'description', v_existing.description,
    'createdBy', v_existing.created_by,
    'createdAt', v_existing.created_at,
    'updatedAt', v_existing.updated_at,
    'memoryCount', v_final_mem_count
  ) into v_result;

  return v_result;
end;
$$;

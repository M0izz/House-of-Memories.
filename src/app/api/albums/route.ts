import { NextResponse } from "next/server";
import { z } from "zod";
import { fetchAlbums, createAlbumRecord } from "@/lib/repositories/memory-repository";
import {
  requireAuthSpace,
  readJsonBodyWithLimit,
  safeErrorResponse,
  sanitizeMediaUrl,
} from "@/lib/api-security";

const CreateAlbumSchema = z.object({
  title: z.string().trim().min(1, "Album title is required").max(120, "Album title must not exceed 120 characters"),
  description: z.string().trim().max(2000).optional().nullable(),
  coverImageUrl: z.string().trim().max(1000).optional().nullable(),
});

const ALLOWED_SORTS = new Set(["newest", "oldest", "alphabetical", "recently_updated"]);

export async function GET(request: Request) {
  try {
    const authCheck = await requireAuthSpace({ requireSpace: false });
    if (!authCheck.ok) return authCheck.response;

    const { searchParams } = new URL(request.url);
    const search = searchParams.get("search")?.trim().slice(0, 100) || undefined;
    const rawSort = searchParams.get("sort") || "recently_updated";
    const sort = (ALLOWED_SORTS.has(rawSort) ? rawSort : "recently_updated") as
      | "newest"
      | "oldest"
      | "alphabetical"
      | "recently_updated";

    const result = await fetchAlbums({ search, sort });

    return NextResponse.json({
      success: true,
      albums: result.albums,
      totalAlbums: result.totalAlbums,
      totalMemories: result.totalMemories,
      isDemoMode: result.isDemoMode,
      ...(result.unassignedSpace ? { unassignedSpace: true } : {}),
    });
  } catch (error) {
    return safeErrorResponse(error, "Failed to list albums");
  }
}

export async function POST(request: Request) {
  try {
    const authCheck = await requireAuthSpace({ requireSpace: true });
    if (!authCheck.ok) return authCheck.response;

    const body = await readJsonBodyWithLimit(request);
    const validated = CreateAlbumSchema.safeParse(body);

    if (!validated.success) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: validated.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const safeCover = validated.data.coverImageUrl
      ? sanitizeMediaUrl(validated.data.coverImageUrl)
      : undefined;
    if (validated.data.coverImageUrl && !safeCover) {
      return NextResponse.json(
        { error: "Invalid cover image URL protocol." },
        { status: 400 }
      );
    }

    const { album, isDemoMode } = await createAlbumRecord({
      title: validated.data.title,
      description: validated.data.description || undefined,
      coverImageUrl: safeCover || undefined,
    });

    return NextResponse.json({
      success: true,
      album,
      isDemoMode,
    });
  } catch (error) {
    return safeErrorResponse(error, "Failed to create album");
  }
}

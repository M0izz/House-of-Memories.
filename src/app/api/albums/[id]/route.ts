import { NextResponse } from "next/server";
import { z } from "zod";
import {
  fetchAlbumById,
  updateAlbumRecord,
  deleteAlbumRecord,
} from "@/lib/repositories/memory-repository";
import {
  requireAuthSpace,
  readJsonBodyWithLimit,
  isValidRecordId,
  sanitizeMediaUrl,
  safeErrorResponse,
} from "@/lib/api-security";

const UpdateAlbumSchema = z.object({
  title: z.string().trim().min(1, "Album title cannot be empty").max(120).optional(),
  description: z.string().trim().max(2000).optional().nullable(),
  coverImageUrl: z.string().trim().max(1000).optional().nullable(),
  isFavorite: z.boolean().optional(),
});

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await requireAuthSpace({ requireSpace: true });
    if (!authCheck.ok) return authCheck.response;

    const { id } = await params;
    if (!isValidRecordId(id, authCheck.auth.isDemoMode)) {
      return NextResponse.json({ error: "Invalid album identifier." }, { status: 400 });
    }

    const { album, isDemoMode } = await fetchAlbumById(id);

    if (!album) {
      return NextResponse.json({ error: "Album not found" }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      album,
      isDemoMode,
    });
  } catch (error) {
    return safeErrorResponse(error, "Failed to fetch album");
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await requireAuthSpace({ requireSpace: true });
    if (!authCheck.ok) return authCheck.response;

    const { id } = await params;
    if (!isValidRecordId(id, authCheck.auth.isDemoMode)) {
      return NextResponse.json({ error: "Invalid album identifier." }, { status: 400 });
    }

    const body = await readJsonBodyWithLimit(request);
    const validated = UpdateAlbumSchema.safeParse(body);
    if (!validated.success) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: validated.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    let safeCover: string | undefined;
    if (validated.data.coverImageUrl) {
      const sanitized = sanitizeMediaUrl(validated.data.coverImageUrl);
      if (!sanitized) {
        return NextResponse.json(
          { error: "Invalid cover image URL protocol." },
          { status: 400 }
        );
      }
      safeCover = sanitized;
    }

    const { album, isDemoMode } = await updateAlbumRecord(id, {
      title: validated.data.title,
      description: validated.data.description,
      coverImageUrl: safeCover,
      isFavorite: validated.data.isFavorite,
    });

    if (!album) {
      return NextResponse.json({ error: "Album not found" }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      album,
      isDemoMode,
    });
  } catch (error) {
    return safeErrorResponse(error, "Failed to update album");
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await requireAuthSpace({ requireSpace: true });
    if (!authCheck.ok) return authCheck.response;

    const { id } = await params;
    if (!isValidRecordId(id, authCheck.auth.isDemoMode)) {
      return NextResponse.json({ error: "Invalid album identifier." }, { status: 400 });
    }

    const { success, isDemoMode } = await deleteAlbumRecord(id);

    if (!success) {
      return NextResponse.json({ error: "Album not found" }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      message: "Album deleted successfully. Associated memories were preserved in the archive.",
      isDemoMode,
    });
  } catch (error) {
    return safeErrorResponse(error, "Failed to delete album");
  }
}

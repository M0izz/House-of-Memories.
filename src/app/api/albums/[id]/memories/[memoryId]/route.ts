import { NextResponse } from "next/server";
import { unlinkMemoryFromAlbum } from "@/lib/repositories/memory-repository";
import {
  requireAuthSpace,
  isValidRecordId,
  safeErrorResponse,
} from "@/lib/api-security";

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string; memoryId: string }> }
) {
  try {
    const authCheck = await requireAuthSpace({ requireSpace: true });
    if (!authCheck.ok) return authCheck.response;

    const { id: albumId, memoryId } = await params;
    if (
      !isValidRecordId(albumId, authCheck.auth.isDemoMode) ||
      !isValidRecordId(memoryId, authCheck.auth.isDemoMode)
    ) {
      return NextResponse.json(
        { error: "Invalid album or memory identifier." },
        { status: 400 }
      );
    }

    const { success, isDemoMode } = await unlinkMemoryFromAlbum(albumId, memoryId);

    if (!success) {
      return NextResponse.json(
        { error: "Memory was not found in this album" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Memory removed from album. Original memory remains preserved in archive.",
      isDemoMode,
    });
  } catch (error) {
    return safeErrorResponse(error, "Failed to remove memory from album");
  }
}

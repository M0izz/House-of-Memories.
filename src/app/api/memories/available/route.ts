import { NextResponse } from "next/server";
import { fetchAvailableMemoriesForAlbum } from "@/lib/repositories/memory-repository";
import {
  requireAuthSpace,
  isValidRecordId,
  safeErrorResponse,
} from "@/lib/api-security";

export async function GET(request: Request) {
  try {
    const authCheck = await requireAuthSpace({ requireSpace: false });
    if (!authCheck.ok) return authCheck.response;

    const { searchParams } = new URL(request.url);
    const albumId = searchParams.get("albumId")?.trim() || "";

    if (albumId && !isValidRecordId(albumId, authCheck.auth.isDemoMode)) {
      return NextResponse.json({ error: "Invalid album identifier." }, { status: 400 });
    }

    const { items, isDemoMode, unassignedSpace } =
      await fetchAvailableMemoriesForAlbum(albumId);

    return NextResponse.json({
      success: true,
      items,
      isDemoMode,
      ...(unassignedSpace ? { unassignedSpace: true } : {}),
    });
  } catch (error) {
    return safeErrorResponse(error, "Failed to fetch available memories");
  }
}

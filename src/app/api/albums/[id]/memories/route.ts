import { NextResponse } from "next/server";
import { z } from "zod";
import { linkMemoriesToAlbum } from "@/lib/repositories/memory-repository";
import {
  requireAuthSpace,
  readJsonBodyWithLimit,
  isValidRecordId,
  safeErrorResponse,
} from "@/lib/api-security";

const LinkMemoriesSchema = z.object({
  memoryIds: z.array(z.string().min(1).max(100)).min(1, "At least one memory must be selected").max(100),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await requireAuthSpace({ requireSpace: true });
    if (!authCheck.ok) return authCheck.response;

    const { id: albumId } = await params;
    if (!isValidRecordId(albumId, authCheck.auth.isDemoMode)) {
      return NextResponse.json({ error: "Invalid album identifier." }, { status: 400 });
    }

    const body = await readJsonBodyWithLimit(request);
    const validated = LinkMemoriesSchema.safeParse(body);

    if (!validated.success) {
      return NextResponse.json(
        { error: "At least one valid memory must be selected" },
        { status: 400 }
      );
    }

    for (const memId of validated.data.memoryIds) {
      if (!isValidRecordId(memId, authCheck.auth.isDemoMode)) {
        return NextResponse.json(
          { error: "Invalid memory identifier in selection." },
          { status: 400 }
        );
      }
    }

    const result = await linkMemoriesToAlbum(albumId, validated.data.memoryIds);

    return NextResponse.json({
      success: true,
      addedCount: result.addedCount,
      duplicateCount: result.duplicateCount,
      isDemoMode: result.isDemoMode,
      message: `Added ${result.addedCount} ${result.addedCount === 1 ? "memory" : "memories"} to album.`,
    });
  } catch (error) {
    return safeErrorResponse(error, "Failed to add memories to album");
  }
}

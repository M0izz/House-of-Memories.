import { NextResponse } from "next/server";
import { z } from "zod";
import {
  insertMemoryRecord,
  linkMemoriesToAlbum,
} from "@/lib/repositories/memory-repository";
import {
  verifyAndCompleteUpload,
  assertStoragePathOwnership,
  isR2Configured,
} from "@/lib/storage/r2";
import {
  requireAuthSpace,
  readJsonBodyWithLimit,
  isValidRecordId,
  safeErrorResponse,
} from "@/lib/api-security";

const CompleteUploadSchema = z.object({
  reservationId: z.string().trim().min(1, "reservationId is required").max(120),
  storagePath: z.string().trim().min(1, "storagePath is required").max(500),
  title: z.string().trim().max(150).optional(),
  caption: z.string().trim().max(2000).optional(),
  story: z.string().trim().max(5000).optional(),
  albumId: z.string().trim().max(100).optional(),
  tag: z.string().trim().max(60).optional(),
  location: z.string().trim().max(150).optional(),
  mediaType: z.enum(["image", "video", "audio"]).optional(),
});

export async function POST(request: Request) {
  try {
    const authCheck = await requireAuthSpace({ requireSpace: true });
    if (!authCheck.ok) return authCheck.response;

    const { auth } = authCheck;
    if (!auth.spaceId || !auth.userId) {
      return NextResponse.json(
        { error: "Forbidden: Active space membership required." },
        { status: 403 }
      );
    }

    const body = await readJsonBodyWithLimit(request);
    const validated = CompleteUploadSchema.safeParse(body);
    if (!validated.success) {
      return NextResponse.json(
        { error: "reservationId and storagePath are required" },
        { status: 400 }
      );
    }

    const {
      reservationId,
      storagePath,
      title,
      caption,
      story,
      albumId,
      tag,
      location,
      mediaType,
    } = validated.data;

    if (albumId && !isValidRecordId(albumId, auth.isDemoMode)) {
      return NextResponse.json({ error: "Invalid album identifier." }, { status: 400 });
    }

    const sanitizedPath = assertStoragePathOwnership(storagePath, auth.spaceId);

    // 1. Verify object exists in storage and reservation belongs to caller
    const { verified, reservation } = await verifyAndCompleteUpload({
      reservationId,
      storagePath: sanitizedPath,
      expectedSpaceId: auth.spaceId,
      expectedUserId: auth.userId,
    });

    if (!verified) {
      return NextResponse.json(
        { error: "Upload verification failed" },
        { status: 400 }
      );
    }

    // 2. Register real memory record in database
    const titleFromName =
      title?.trim() ||
      reservation.fileName.replace(/\.[^/.]+$/, "").replace(/[-_]/g, " ");

    const displayUrl = isR2Configured()
      ? sanitizedPath
      : `/api/media/local/${sanitizedPath}`;

    const resolvedMediaType =
      mediaType ||
      (reservation.mimeType.startsWith("video/")
        ? "video"
        : reservation.mimeType.startsWith("audio/")
          ? "audio"
          : "image");

    const { memory } = await insertMemoryRecord({
      title: titleFromName,
      caption: caption?.trim() || "",
      story: story?.trim() || "",
      imageUrl: displayUrl,
      mediaType: resolvedMediaType,
      fileSizeBytes: reservation.fileSizeBytes,
      mimeType: reservation.mimeType,
      tag: tag || "Memories",
      location: location || "Our Sanctuary",
      isFavorite: false,
      author: "Both of Us",
    });

    // 3. Associate with album if requested (validates album belongs to caller's space)
    if (albumId && memory?.id) {
      await linkMemoriesToAlbum(albumId, [memory.id]);
    }

    return NextResponse.json({
      success: true,
      memory,
      message: "Media verified and registered in private memory archive.",
    });
  } catch (error) {
    return safeErrorResponse(error, "Failed to complete upload");
  }
}

import { NextResponse } from "next/server";
import { Readable } from "stream";
import {
  getReservation,
  assertStoragePathOwnership,
  isR2Configured,
  MAX_FILE_SIZE_BYTES,
} from "@/lib/storage/r2";
import { LocalStorageProvider } from "@/lib/storage/providers/local-provider";
import { requireAuthSpace, safeErrorResponse } from "@/lib/api-security";

export async function PUT(request: Request) {
  try {
    // Strictly prohibited in production or when R2 is configured
    if (process.env.NODE_ENV === "production" || isR2Configured()) {
      return NextResponse.json(
        { error: "Mock local upload endpoint is disabled in production." },
        { status: 403 }
      );
    }

    const authCheck = await requireAuthSpace({ requireSpace: true });
    if (!authCheck.ok) return authCheck.response;

    const { searchParams } = new URL(request.url);
    const reservationId = searchParams.get("reservationId");
    if (!reservationId) {
      return NextResponse.json({ error: "reservationId is required" }, { status: 400 });
    }

    const reservation = getReservation(reservationId);
    if (!reservation) {
      return NextResponse.json({ error: "Reservation not found or expired" }, { status: 404 });
    }

    if (
      reservation.spaceId !== authCheck.auth.spaceId ||
      reservation.userId !== authCheck.auth.userId
    ) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    if (Date.now() > reservation.expiresAt) {
      return NextResponse.json({ error: "Reservation expired." }, { status: 400 });
    }

    const sanitizedPath = assertStoragePathOwnership(
      reservation.storagePath,
      authCheck.auth.spaceId
    );

    const arrayBuffer = await request.arrayBuffer();
    if (arrayBuffer.byteLength === 0 || arrayBuffer.byteLength > MAX_FILE_SIZE_BYTES) {
      return NextResponse.json({ error: "Invalid uploaded file size." }, { status: 400 });
    }

    // Explicitly permit local provider for offline dev upload flow
    const prevAllow = process.env.ALLOW_LOCAL_STORAGE;
    process.env.ALLOW_LOCAL_STORAGE = "true";
    try {
      const localProvider = new LocalStorageProvider();
      await localProvider.uploadStream(
        sanitizedPath,
        Readable.from([Buffer.from(arrayBuffer)]),
        { mimeType: reservation.mimeType }
      );
    } finally {
      if (prevAllow === undefined) {
        delete process.env.ALLOW_LOCAL_STORAGE;
      } else {
        process.env.ALLOW_LOCAL_STORAGE = prevAllow;
      }
    }

    return NextResponse.json({ success: true, storagePath: sanitizedPath });
  } catch (error) {
    return safeErrorResponse(error, "Failed to write local dev upload");
  }
}

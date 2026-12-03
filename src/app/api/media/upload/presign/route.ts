import { NextResponse } from "next/server";
import { z } from "zod";
import { createUploadAuthorization } from "@/lib/storage/r2";
import {
  requireAuthSpace,
  readJsonBodyWithLimit,
  safeErrorResponse,
} from "@/lib/api-security";

const PresignSchema = z.object({
  fileName: z.string().trim().min(1, "fileName is required").max(255),
  fileSizeBytes: z.number().finite().positive("fileSizeBytes must be positive"),
  mimeType: z.string().trim().min(1, "mimeType is required").max(120),
});

export async function POST(request: Request) {
  try {
    const authCheck = await requireAuthSpace({ requireSpace: true });
    if (!authCheck.ok) return authCheck.response;

    const { auth } = authCheck;
    if (!auth.spaceId || !auth.userId) {
      return NextResponse.json(
        { error: "Forbidden: Active space membership and user identity required." },
        { status: 403 }
      );
    }

    const body = await readJsonBodyWithLimit(request);
    const validated = PresignSchema.safeParse({
      ...body,
      fileSizeBytes: Number(body?.fileSizeBytes),
    });

    if (!validated.success) {
      return NextResponse.json(
        { error: "fileName, valid fileSizeBytes, and mimeType are required" },
        { status: 400 }
      );
    }

    const authorization = await createUploadAuthorization({
      spaceId: auth.spaceId,
      userId: auth.userId,
      fileName: validated.data.fileName,
      fileSizeBytes: validated.data.fileSizeBytes,
      mimeType: validated.data.mimeType,
    });

    return NextResponse.json({
      success: true,
      ...authorization,
    });
  } catch (error) {
    return safeErrorResponse(error, "Failed to authorize upload");
  }
}

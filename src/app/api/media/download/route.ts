import { NextResponse } from "next/server";
import { getAuthorizedDownloadUrl, assertStoragePathOwnership } from "@/lib/storage/r2";
import { requireAuthSpace, safeErrorResponse } from "@/lib/api-security";

export async function GET(request: Request) {
  try {
    const authCheck = await requireAuthSpace({ requireSpace: true });
    if (!authCheck.ok) return authCheck.response;

    const { searchParams } = new URL(request.url);
    const storagePath = searchParams.get("storagePath");

    if (!storagePath) {
      return NextResponse.json(
        { error: "storagePath parameter is required" },
        { status: 400 }
      );
    }

    const sanitizedPath = assertStoragePathOwnership(
      storagePath,
      authCheck.auth.spaceId
    );

    const downloadUrl = await getAuthorizedDownloadUrl(sanitizedPath);

    return NextResponse.json({
      success: true,
      downloadUrl,
    });
  } catch (error) {
    return safeErrorResponse(error, "Failed to generate download URL");
  }
}

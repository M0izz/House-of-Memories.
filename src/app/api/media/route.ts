import { NextResponse } from "next/server";
import { deleteR2Object, assertStoragePathOwnership } from "@/lib/storage/r2";
import { requireAuthSpace, safeErrorResponse } from "@/lib/api-security";

export async function DELETE(request: Request) {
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

    const deleted = await deleteR2Object(sanitizedPath);

    return NextResponse.json({
      success: deleted,
      message: "Media object deleted from private storage.",
    });
  } catch (error) {
    return safeErrorResponse(error, "Failed to delete media object");
  }
}

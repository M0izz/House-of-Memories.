import { NextResponse } from "next/server";
import { assertStoragePathOwnership, isR2Configured } from "@/lib/storage/r2";
import { LocalStorageProvider } from "@/lib/storage/providers/local-provider";
import { requireAuthSpace, safeErrorResponse } from "@/lib/api-security";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ key: string[] }> }
) {
  try {
    if (process.env.NODE_ENV === "production" || isR2Configured()) {
      return NextResponse.json(
        { error: "Local media serving is disabled in production." },
        { status: 403 }
      );
    }

    const authCheck = await requireAuthSpace({ requireSpace: true });
    if (!authCheck.ok) return authCheck.response;

    const { key } = await params;
    const rawPath = (key || []).join("/");
    const sanitizedPath = assertStoragePathOwnership(
      rawPath,
      authCheck.auth.spaceId
    );

    const prevAllow = process.env.ALLOW_LOCAL_STORAGE;
    process.env.ALLOW_LOCAL_STORAGE = "true";
    try {
      const localProvider = new LocalStorageProvider();
      const { stream, contentType, contentLength } =
        await localProvider.downloadStream(sanitizedPath);

      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const buffer = Buffer.concat(chunks);

      return new NextResponse(buffer, {
        status: 200,
        headers: {
          "Content-Type": contentType || "application/octet-stream",
          "Content-Length": String(contentLength || buffer.length),
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, max-age=3600",
        },
      });
    } finally {
      if (prevAllow === undefined) {
        delete process.env.ALLOW_LOCAL_STORAGE;
      } else {
        process.env.ALLOW_LOCAL_STORAGE = prevAllow;
      }
    }
  } catch (error) {
    return safeErrorResponse(error, "Failed to read local media asset");
  }
}

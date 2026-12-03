import { NextResponse } from "next/server";
import { z } from "zod";
import {
  fetchAllMemories,
  insertMemoryRecord,
} from "@/lib/repositories/memory-repository";
import {
  requireAuthSpace,
  readJsonBodyWithLimit,
  sanitizeMediaUrl,
  safeErrorResponse,
} from "@/lib/api-security";

const MemoryInputSchema = z.object({
  title: z.string().trim().max(150).optional(),
  caption: z.string().trim().max(2000).optional(),
  story: z.string().trim().max(5000).optional(),
  imageUrl: z.string().trim().max(2048).optional(),
  mediaType: z.enum(["image", "video", "audio"]).optional(),
  tag: z.string().trim().max(60).optional(),
  location: z.string().trim().max(150).optional(),
  capturedAt: z.string().trim().max(64).optional(),
  isFavorite: z.boolean().optional(),
  fileSizeBytes: z.number().nonnegative().optional(),
  mimeType: z.string().trim().max(120).optional(),
});

const BulkOrSingleMemorySchema = z.union([
  z.object({
    items: z.array(MemoryInputSchema).min(1).max(100),
  }),
  MemoryInputSchema,
]);

export async function GET() {
  try {
    const authCheck = await requireAuthSpace({ requireSpace: false });
    if (!authCheck.ok) return authCheck.response;

    const { memories, isDemoMode, unassignedSpace } = await fetchAllMemories();
    return NextResponse.json({
      success: true,
      memories,
      isDemoMode,
      ...(unassignedSpace ? { unassignedSpace: true } : {}),
    });
  } catch (error) {
    return safeErrorResponse(error, "Failed to list memories");
  }
}

export async function POST(request: Request) {
  try {
    const authCheck = await requireAuthSpace({ requireSpace: true });
    if (!authCheck.ok) return authCheck.response;

    const body = await readJsonBodyWithLimit(request, 256 * 1024);
    const validated = BulkOrSingleMemorySchema.safeParse(body);
    if (!validated.success) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: validated.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const sanitizeItem = (item: z.infer<typeof MemoryInputSchema>) => {
      if (item.imageUrl) {
        const cleanUrl = sanitizeMediaUrl(item.imageUrl);
        if (!cleanUrl) {
          throw new Error("Invalid media URL protocol.");
        }
        return { ...item, imageUrl: cleanUrl };
      }
      return item;
    };

    if ("items" in validated.data) {
      const sanitizedItems = validated.data.items.map(sanitizeItem);
      const createdResults = await Promise.all(
        sanitizedItems.map((item) => insertMemoryRecord(item))
      );
      return NextResponse.json({
        success: true,
        count: createdResults.length,
        memories: createdResults.map((r) => r.memory),
        isDemoMode: createdResults[0]?.isDemoMode ?? false,
      });
    }

    const sanitizedSingle = sanitizeItem(validated.data);
    const { memory, isDemoMode } = await insertMemoryRecord(sanitizedSingle);
    return NextResponse.json({
      success: true,
      memory,
      isDemoMode,
    });
  } catch (error) {
    return safeErrorResponse(error, "Failed to create memory");
  }
}

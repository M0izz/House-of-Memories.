import { NextResponse } from "next/server";
import { z } from "zod";
import {
  requireAuthSpace,
  readJsonBodyWithLimit,
  safeErrorResponse,
} from "@/lib/api-security";

const TestNotificationSchema = z.object({
  recipientName: z.string().trim().min(1).max(80).optional(),
});

export async function POST(request: Request) {
  try {
    const authCheck = await requireAuthSpace({ requireSpace: true });
    if (!authCheck.ok) return authCheck.response;

    const body = await readJsonBodyWithLimit(request, 4 * 1024);
    const validated = TestNotificationSchema.safeParse(body);
    if (!validated.success) {
      return NextResponse.json(
        { error: "Invalid notification test payload." },
        { status: 400 }
      );
    }

    const recipientName = validated.data.recipientName || "Maya";

    const notificationPayload = {
      title: "It's your special day! ♡",
      body: `Another year, another chapter, and countless more memories waiting to be made. Happy Birthday, ${recipientName}! ✨`,
      url: "/birthday",
      timestamp: new Date().toISOString(),
    };

    return NextResponse.json({
      success: true,
      message: "Test notification payload prepared",
      payload: notificationPayload,
      isDemoMode: authCheck.auth.isDemoMode,
    });
  } catch (error) {
    return safeErrorResponse(error, "Failed to trigger test notification");
  }
}

import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import {
  requireAuthSpace,
  readJsonBodyWithLimit,
  safeErrorResponse,
} from "@/lib/api-security";

const PushSubscriptionSchema = z.object({
  subscription: z.object({
    endpoint: z
      .string()
      .url("Invalid push endpoint URL")
      .refine((u) => u.startsWith("https://"), "Push endpoint must use HTTPS"),
    keys: z
      .object({
        p256dh: z.string().min(1).max(512),
        auth: z.string().min(1).max(512),
      })
      .optional(),
  }),
  userAgent: z.string().trim().max(500).optional(),
});

export async function POST(request: Request) {
  try {
    const authCheck = await requireAuthSpace({ requireSpace: true });
    if (!authCheck.ok) return authCheck.response;

    const body = await readJsonBodyWithLimit(request, 16 * 1024);
    const validated = PushSubscriptionSchema.safeParse(body);

    if (!validated.success) {
      return NextResponse.json(
        { error: "Invalid subscription payload" },
        { status: 400 }
      );
    }

    const { subscription, userAgent } = validated.data;
    const { auth } = authCheck;

    if (!auth.isDemoMode && auth.userId) {
      const supabase: any = await createClient();
      const { error } = await supabase.from("push_subscriptions").upsert(
        {
          user_id: auth.userId,
          endpoint: subscription.endpoint,
          p256dh: subscription.keys?.p256dh || "",
          auth: subscription.keys?.auth || "",
          user_agent: userAgent || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "endpoint" }
      );

      if (error) throw error;
    }

    return NextResponse.json({
      success: true,
      message: "Push subscription registered successfully",
      endpoint: subscription.endpoint,
      isDemoMode: auth.isDemoMode,
    });
  } catch (error) {
    return safeErrorResponse(error, "Failed to save subscription");
  }
}

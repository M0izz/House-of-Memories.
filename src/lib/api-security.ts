// ============================================================================
// House of Memories — Shared API Security, Validation & Error Helpers
// ============================================================================

import { NextResponse } from "next/server";
import { getAuthContext } from "./repositories/memory-repository.ts";
import {
  PayloadTooLargeError,
  InvalidJsonError,
} from "./security-validation.ts";

export {
  DEFAULT_MAX_JSON_BYTES,
  isValidUuid,
  isValidRecordId,
  escapeLikePattern,
  sanitizeMediaUrl,
  PayloadTooLargeError,
  InvalidJsonError,
  readJsonBodyWithLimit,
} from "./security-validation.ts";

export type AuthSpaceSuccess = {
  ok: true;
  auth: {
    isAuthenticated: boolean;
    userId: string | null;
    spaceId: string | null;
    isDemoMode: boolean;
  };
};

export type AuthSpaceFailure = {
  ok: false;
  response: NextResponse;
};

/**
 * Verifies the caller's Supabase session (or explicit dev mode) and space membership.
 */
export async function requireAuthSpace(options?: {
  requireSpace?: boolean;
}): Promise<AuthSpaceSuccess | AuthSpaceFailure> {
  const requireSpace = options?.requireSpace ?? true;

  let auth;
  try {
    auth = await getAuthContext();
  } catch (err: any) {
    console.error("[API Security] Auth context check failed:", err);
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Service authentication configuration error." },
        { status: 500 }
      ),
    };
  }

  if (!auth.isAuthenticated) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      ),
    };
  }

  if (requireSpace && !auth.spaceId && !auth.isDemoMode) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Forbidden: You must belong to an active memory space." },
        { status: 403 }
      ),
    };
  }

  return { ok: true, auth };
}

/**
 * Formats an error response without leaking internal database schema/SQL messages on 500s.
 */
export function safeErrorResponse(
  error: unknown,
  fallbackMessage: string
): NextResponse {
  if (error instanceof PayloadTooLargeError) {
    return NextResponse.json({ error: error.message }, { status: 413 });
  }
  if (error instanceof InvalidJsonError) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  const msg = error instanceof Error ? error.message : "";

  if (msg.includes("Authentication required") || msg.includes("Please sign in")) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  if (msg.includes("Unauthorized") || msg.includes("Forbidden") || msg.includes("Access denied")) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }
  if (msg.includes("not found")) {
    return NextResponse.json({ error: "Resource not found." }, { status: 404 });
  }
  if (
    msg.includes("Atomic rollback") ||
    msg.includes("Invalid") ||
    msg.includes("Validation") ||
    msg.includes("required") ||
    msg.includes("Unsupported file type") ||
    msg.includes("exceeds maximum") ||
    msg.includes("quota exceeded") ||
    msg.includes("expired") ||
    msg.includes("mismatch")
  ) {
    return NextResponse.json({ error: msg }, { status: 400 });
  }

  console.error(`[API Error] ${fallbackMessage}:`, error);
  return NextResponse.json({ error: fallbackMessage }, { status: 500 });
}

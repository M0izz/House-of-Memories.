// ============================================================================
// House of Memories — Framework-Agnostic Security & Input Validation Helpers
// ============================================================================

export const DEFAULT_MAX_JSON_BYTES = 100 * 1024; // 100 KB

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_DEV_ID_REGEX = /^[a-zA-Z0-9_-]{1,100}$/;

export function isValidUuid(value: string): boolean {
  return typeof value === "string" && UUID_REGEX.test(value);
}

export function isValidRecordId(value: string, isDemoMode: boolean): boolean {
  if (!value || typeof value !== "string") return false;
  return isDemoMode ? SAFE_DEV_ID_REGEX.test(value) : UUID_REGEX.test(value);
}

export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function sanitizeMediaUrl(url?: string | null): string | null {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  if (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("/")
  ) {
    return trimmed;
  }
  return null;
}

export class PayloadTooLargeError extends Error {
  readonly status = 413;
  constructor(maxBytes: number) {
    super(`Payload too large. Maximum request size is ${Math.round(maxBytes / 1024)} KB.`);
  }
}

export class InvalidJsonError extends Error {
  readonly status = 400;
  constructor() {
    super("Invalid JSON request body.");
  }
}

/**
 * Reads and parses a JSON request body while strictly enforcing a byte-size ceiling
 * even when Transfer-Encoding: chunked omits Content-Length.
 */
export async function readJsonBodyWithLimit<T = any>(
  request: Request,
  maxBytes: number = DEFAULT_MAX_JSON_BYTES
): Promise<T> {
  const contentLength = request.headers.get("content-length");
  if (contentLength) {
    const declared = parseInt(contentLength, 10);
    if (!Number.isNaN(declared) && declared > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    throw new InvalidJsonError();
  }

  if (Buffer.byteLength(rawText, "utf8") > maxBytes) {
    throw new PayloadTooLargeError(maxBytes);
  }

  if (!rawText.trim()) {
    return {} as T;
  }

  try {
    return JSON.parse(rawText) as T;
  } catch {
    throw new InvalidJsonError();
  }
}

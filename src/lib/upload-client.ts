// ============================================================================
// House of Memories — Authenticated Presigned Upload Client Helper
// ============================================================================

const EXT_MIME_MAP: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
};

export function resolveMimeType(file: File): string {
  if (file.type && file.type.trim() !== "") {
    return file.type.toLowerCase();
  }
  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  return EXT_MIME_MAP[ext] || "application/octet-stream";
}

export async function uploadMemoryFile(params: {
  file: File;
  title?: string;
  caption?: string;
  story?: string;
  tag?: string;
  location?: string;
  albumId?: string;
  mediaType?: "image" | "video" | "audio";
}) {
  const { file, title, caption, story, tag, location, albumId, mediaType } = params;
  const mimeType = resolveMimeType(file);

  // 1. Request short-lived presigned upload authorization (validates MIME, size, quota)
  const presignRes = await fetch("/api/media/upload/presign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fileName: file.name,
      fileSizeBytes: file.size,
      mimeType,
    }),
  });

  const presignData = await presignRes.json();
  if (!presignRes.ok) {
    throw new Error(presignData.error || `Upload rejected for ${file.name}`);
  }

  // 2. Upload file bytes directly to signed URL (R2 or dev local endpoint)
  const putRes = await fetch(presignData.uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Type": mimeType,
    },
    body: file,
  });

  if (!putRes.ok) {
    throw new Error(`Failed to transfer ${file.name} to private storage.`);
  }

  // 3. Complete & verify upload, registering memory metadata in PostgreSQL
  const completeRes = await fetch("/api/media/upload/complete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      reservationId: presignData.reservationId,
      storagePath: presignData.storagePath,
      title,
      caption,
      story,
      tag,
      location,
      albumId,
      mediaType,
    }),
  });

  const completeData = await completeRes.json();
  if (!completeRes.ok) {
    throw new Error(completeData.error || `Failed to verify upload for ${file.name}`);
  }

  return completeData.memory;
}

// ============================================================================
// House of Memories — Security & Hardening Regression Test Suite
// ============================================================================

import fs from "fs";
import path from "path";
import {
  fetchAlbums,
  createAlbumRecord,
  fetchAllMemories,
  insertMemoryRecord,
} from "../../src/lib/repositories/memory-repository.ts";
import {
  createUploadAuthorization,
  verifyAndCompleteUpload,
  getAuthorizedDownloadUrl,
  deleteR2Object,
  assertStoragePathOwnership,
} from "../../src/lib/storage/r2.ts";
import {
  isValidRecordId,
  sanitizeMediaUrl,
  escapeLikePattern,
  readJsonBodyWithLimit,
  PayloadTooLargeError,
  InvalidJsonError,
} from "../../src/lib/security-validation.ts";
import { exportDatabase } from "../db-backup.mjs";
import { restoreDatabase } from "../db-restore.mjs";

let passed = 0;
let failed = 0;

function assert(condition, name) {
  if (condition) {
    console.log(`  ✓ ${name}`);
    passed++;
  } else {
    console.error(`  ❌ ${name}`);
    failed++;
  }
}

async function runSecurityTests() {
  console.log("============================================================");
  console.log("🔒 House of Memories — Security Hardening Regression Tests");
  console.log("============================================================\n");

  // 1. Memory Repository Fail-Closed in Production
  console.log("1. Memory Repository Production Fail-Closed Enforcement");
  {
    const prevEnv = process.env.NODE_ENV;
    const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const prevKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    process.env.NODE_ENV = "production";
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    for (const [label, fn] of [
      ["fetchAlbums", () => fetchAlbums()],
      ["createAlbumRecord", () => createAlbumRecord({ title: "Should Fail" })],
      ["fetchAllMemories", () => fetchAllMemories()],
      ["insertMemoryRecord", () => insertMemoryRecord({ title: "Should Fail" })],
    ]) {
      let threw = false;
      try {
        await fn();
      } catch (err) {
        threw = true;
        assert(
          err.message.includes("Production configuration error"),
          `${label} fails closed in production without Supabase`
        );
      }
      assert(threw, `${label} did not fall back silently to .data`);
    }

    process.env.NODE_ENV = prevEnv;
    if (prevUrl) process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    if (prevKey) process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevKey;
  }

  // 2. R2 Storage Fail-Closed in Production & Reservation Ownership
  console.log("\n2. R2 Storage Fail-Closed & Reservation Ownership");
  {
    const prevEnv = process.env.NODE_ENV;
    const prevAcc = process.env.R2_ACCOUNT_ID;
    process.env.NODE_ENV = "production";
    delete process.env.R2_ACCOUNT_ID;

    let presignFailed = false;
    try {
      await createUploadAuthorization({
        spaceId: "space-a",
        userId: "user-1",
        fileName: "pic.jpg",
        fileSizeBytes: 1024,
        mimeType: "image/jpeg",
      });
    } catch {
      presignFailed = true;
    }
    assert(presignFailed, "createUploadAuthorization fails closed in production without R2");

    let downloadFailed = false;
    try {
      await getAuthorizedDownloadUrl("spaces/space-a/2026/01/pic.jpg");
    } catch {
      downloadFailed = true;
    }
    assert(downloadFailed, "getAuthorizedDownloadUrl fails closed in production without R2");

    let deleteFailed = false;
    try {
      await deleteR2Object("spaces/space-a/2026/01/pic.jpg");
    } catch {
      deleteFailed = true;
    }
    assert(deleteFailed, "deleteR2Object fails closed in production without R2");

    process.env.NODE_ENV = prevEnv;
    if (prevAcc) process.env.R2_ACCOUNT_ID = prevAcc;

    // Cross-space / cross-user reservation completion check (non-prod)
    const authRes = await createUploadAuthorization({
      spaceId: "space-a",
      userId: "user-a",
      fileName: "photo.jpg",
      fileSizeBytes: 1024,
      mimeType: "image/jpeg",
    });

    let crossSpaceBlocked = false;
    try {
      await verifyAndCompleteUpload({
        reservationId: authRes.reservationId,
        storagePath: authRes.storagePath,
        expectedSpaceId: "space-b",
        expectedUserId: "user-a",
      });
    } catch {
      crossSpaceBlocked = true;
    }
    assert(crossSpaceBlocked, "Reservation completion rejected for different spaceId");

    let crossUserBlocked = false;
    try {
      await verifyAndCompleteUpload({
        reservationId: authRes.reservationId,
        storagePath: authRes.storagePath,
        expectedSpaceId: "space-a",
        expectedUserId: "user-b",
      });
    } catch {
      crossUserBlocked = true;
    }
    assert(crossUserBlocked, "Reservation completion rejected for different userId");
  }

  // 3. Storage Path Ownership & Traversal Prevention
  console.log("\n3. Storage Path Ownership & Traversal Prevention");
  {
    assert(
      assertStoragePathOwnership("spaces/space-1/2026/12/pic.jpg", "space-1") ===
        "spaces/space-1/2026/12/pic.jpg",
      "Valid space-scoped path accepted"
    );
    assert(
      assertStoragePathOwnership("space-1/asset-1/pic.jpg", "space-1") ===
        "space-1/asset-1/pic.jpg",
      "Valid migration asset path accepted"
    );

    for (const [label, badPath, sid] of [
      ["null spaceId", "spaces/space-1/pic.jpg", null],
      ["cross-space path", "spaces/space-2/pic.jpg", "space-1"],
      ["traversal attack", "spaces/space-1/../../etc/passwd", "space-1"],
      ["empty segment bypass", "spaces//pic.jpg", "space-1"],
      ["no space prefix", "arbitrary/pic.jpg", "space-1"],
      ["null byte injection", "spaces/space-1/pic.jpg\0.png", "space-1"],
    ]) {
      let rejected = false;
      try {
        assertStoragePathOwnership(badPath, sid);
      } catch {
        rejected = true;
      }
      assert(rejected, `Rejected ${label}`);
    }
  }

  // 4. API Input Validation, Chunked Payload Limit & Sanitization
  console.log("\n4. API Input Validation, Chunked Body Limits & Sanitization");
  {
    assert(
      isValidRecordId("550e8400-e29b-41d4-a716-446655440000", false) === true,
      "Valid UUID accepted in production mode"
    );
    assert(
      isValidRecordId("not-a-uuid", false) === false,
      "Invalid UUID rejected in production mode"
    );
    assert(
      isValidRecordId("loc-12345_abc", true) === true,
      "Safe dev ID accepted in demo mode"
    );
    assert(
      isValidRecordId("../bad-id", true) === false,
      "Unsafe characters in ID rejected even in demo mode"
    );

    assert(sanitizeMediaUrl("https://example.com/a.jpg") === "https://example.com/a.jpg", "HTTPS URL allowed");
    assert(sanitizeMediaUrl("/api/media/local/spaces/a/b.jpg") === "/api/media/local/spaces/a/b.jpg", "Relative path allowed");
    assert(sanitizeMediaUrl("javascript:alert(1)") === null, "javascript: URL stripped");
    assert(sanitizeMediaUrl("data:text/html,<script>") === null, "data: URL stripped");

    assert(escapeLikePattern("100%_test\\") === "100\\%\\_test\\\\", "LIKE wildcards escaped");

    // Chunked body without Content-Length header exceeding limit
    const oversizedReq = new Request("http://localhost/api/locations", {
      method: "POST",
      body: JSON.stringify({ name: "a".repeat(2048) }),
    });
    let oversizedCaught = false;
    try {
      await readJsonBodyWithLimit(oversizedReq, 512);
    } catch (err) {
      oversizedCaught = err instanceof PayloadTooLargeError;
    }
    assert(oversizedCaught, "Chunked body without Content-Length enforced at byte limit (413)");

    const badJsonReq = new Request("http://localhost/api/locations", {
      method: "POST",
      body: "{bad json",
    });
    let invalidJsonCaught = false;
    try {
      await readJsonBodyWithLimit(badJsonReq, 512);
    } catch (err) {
      invalidJsonCaught = err instanceof InvalidJsonError;
    }
    assert(invalidJsonCaught, "Malformed JSON throws InvalidJsonError (400)");
  }

  // 5. Backup & Restore Encryption Key Enforcement
  console.log("\n5. Backup & Restore Encryption Key Enforcement");
  {
    const prevBackupKey = process.env.HOM_BACKUP_ENCRYPTION_KEY;
    delete process.env.HOM_BACKUP_ENCRYPTION_KEY;

    let backupRejected = false;
    try {
      await exportDatabase({ customStore: { memory_spaces: [] } });
    } catch (err) {
      backupRejected = err.message.includes("SECURITY ERROR");
    }
    assert(backupRejected, "exportDatabase rejects missing HOM_BACKUP_ENCRYPTION_KEY (no hardcoded key)");

    let restoreRejected = false;
    try {
      await restoreDatabase({ backupPath: "nonexistent.enc", verifyOnly: true });
    } catch (err) {
      restoreRejected = err.message.includes("SECURITY ERROR");
    }
    assert(restoreRejected, "restoreDatabase rejects missing HOM_BACKUP_ENCRYPTION_KEY (no hardcoded key)");

    if (prevBackupKey) process.env.HOM_BACKUP_ENCRYPTION_KEY = prevBackupKey;
  }

  // 6. Migration 008 & Middleware Verification
  console.log("\n6. Migration 008 RLS & Middleware Path Checks");
  {
    const mig008 = fs.readFileSync(
      path.join(process.cwd(), "supabase", "migrations", "008_security_hardening.sql"),
      "utf-8"
    );
    assert(mig008.includes("security definer"), "Migration 008 fixes is_space_member recursion via SECURITY DEFINER");
    assert(mig008.includes("with check"), "Migration 008 adds WITH CHECK to legacy UPDATE policies");
    assert(mig008.includes("prevent_album_space_mutation"), "Migration 008 locks album space_id");

    const mw = fs.readFileSync(
      path.join(process.cwd(), "src", "lib", "supabase", "middleware.ts"),
      "utf-8"
    );
    assert(!mw.includes('pathname.includes(".")'), "Middleware no longer bypasses auth on arbitrary dots in paths");
  }

  console.log("\n============================================================");
  console.log(`Security Tests Summary: ${passed} passed, ${failed} failed`);
  console.log("============================================================\n");

  if (failed > 0) process.exit(1);
}

runSecurityTests().catch((err) => {
  console.error("Security test execution failed:", err);
  process.exit(1);
});

// ============================================================================
// House of Memories — Storage Capacity Monitor & Health API Route (Hardened)
// Authenticated, Space-Scoped, Supabase Metadata Authority
// ============================================================================

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  getPrimaryStorageProvider,
  MinIOStorageProvider,
  R2StorageProvider,
  OCIObjectStorageProvider,
} from "@/lib/storage";
import { requireAuthSpace, safeErrorResponse } from "@/lib/api-security";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const authCheck = await requireAuthSpace({ requireSpace: true });
    if (!authCheck.ok) return authCheck.response;

    const { auth } = authCheck;
    const isDevLocalAllowed =
      process.env.NODE_ENV !== "production" &&
      (process.env.NODE_ENV === "development" ||
        process.env.ALLOW_LOCAL_STORAGE === "true");

    // 1. Query Primary Storage Provider
    const minio = new MinIOStorageProvider();
    const isPrimaryConfigured = minio.isConfigured();

    let primaryDetails: any = {
      provider: minio.name,
      type: minio.type,
      configured: isPrimaryConfigured,
      health: { healthy: false, latencyMs: 0, message: "MinIO unconfigured." },
      capacity: null,
      alertLevel: "normal",
      alertMessage: "Primary storage unconfigured.",
    };

    if (isPrimaryConfigured) {
      const health = await minio.healthCheck();
      const capacity = await minio.getCapacity();

      let alertLevel: "normal" | "info" | "warning" | "critical" = "normal";
      let alertMessage = "Storage capacity is healthy.";

      if (capacity.percentUsed >= 90) {
        alertLevel = "critical";
        alertMessage = "CRITICAL: Storage capacity at or above 90%. Large uploads are restricted.";
      } else if (capacity.percentUsed >= 80) {
        alertLevel = "warning";
        alertMessage = "WARNING: Storage capacity is above 80%. Consider secondary archival.";
      } else if (capacity.percentUsed >= 70) {
        alertLevel = "info";
        alertMessage = "NOTICE: Storage capacity has crossed 70%.";
      }

      primaryDetails = {
        provider: minio.name,
        type: minio.type,
        configured: true,
        health,
        capacity,
        alertLevel,
        alertMessage,
      };
    } else if (isDevLocalAllowed) {
      try {
        const localProvider = getPrimaryStorageProvider();
        const localCapacity = await localProvider.getCapacity();
        const localHealth = await localProvider.healthCheck();

        primaryDetails = {
          provider: localProvider.name,
          type: localProvider.type,
          configured: true,
          isDevelopmentFallback: true,
          health: localHealth,
          capacity: localCapacity,
          alertLevel: "normal",
          alertMessage: "Operating under local development fallback (restricted to dev/test environments).",
        };
      } catch (err: any) {
        primaryDetails.alertMessage = err.message;
      }
    }

    // 2. Query Secondary Storage Providers
    const r2 = new R2StorageProvider();
    const ociObj = new OCIObjectStorageProvider();

    const secondaries = [
      {
        provider: r2.name,
        type: r2.type,
        configured: r2.isConfigured(),
        health: r2.isConfigured()
          ? await r2.healthCheck()
          : { healthy: false, latencyMs: 0, message: "R2 unconfigured." },
        capacity: r2.isConfigured() ? await r2.getCapacity() : null,
      },
      {
        provider: ociObj.name,
        type: ociObj.type,
        configured: ociObj.isConfigured(),
        health: ociObj.isConfigured()
          ? await ociObj.healthCheck()
          : { healthy: false, latencyMs: 0, message: "OCI Object unconfigured." },
        capacity: ociObj.isConfigured() ? await ociObj.getCapacity() : null,
      },
    ];

    // 3. Query Space-Scoped Supabase Metadata
    let totalAssets = 0;
    let totalAssetBytes = 0;
    const coverageCounts = {
      primaryOnly: 0,
      backupPending: 0,
      partiallyBackedUp: 0,
      fullyBackedUp: 0,
      integrityError: 0,
    };
    let pendingJobsCount = 0;
    let failedJobsCount = 0;

    if (!auth.isDemoMode && auth.spaceId) {
      const supabase: any = await createClient();
      const { data: assetsData, error: assetsError } = await supabase
        .from("media_assets")
        .select("id, file_size_bytes, backup_status")
        .eq("space_id", auth.spaceId);

      if (assetsError) {
        throw assetsError;
      }

      const assetIds: string[] = [];
      if (assetsData) {
        totalAssets = assetsData.length;
        for (const asset of assetsData) {
          assetIds.push(asset.id);
          totalAssetBytes += Number(asset.file_size_bytes) || 0;
          if (asset.backup_status === "primary_only") coverageCounts.primaryOnly++;
          else if (asset.backup_status === "backup_pending") coverageCounts.backupPending++;
          else if (asset.backup_status === "partially_backed_up") coverageCounts.partiallyBackedUp++;
          else if (asset.backup_status === "fully_backed_up") coverageCounts.fullyBackedUp++;
          else if (asset.backup_status === "integrity_error") coverageCounts.integrityError++;
        }
      }

      if (assetIds.length > 0) {
        const { data: jobsData, error: jobsError } = await supabase
          .from("backup_jobs")
          .select("id, status")
          .in("media_id", assetIds);

        if (jobsError) {
          throw jobsError;
        }

        if (jobsData) {
          pendingJobsCount = jobsData.filter(
            (j: any) => j.status === "pending" || j.status === "in_progress" || j.status === "processing"
          ).length;
          failedJobsCount = jobsData.filter((j: any) => j.status === "failed").length;
        }
      }
    }

    const drReadinessPercent =
      totalAssets > 0
        ? Math.round(((coverageCounts.partiallyBackedUp + coverageCounts.fullyBackedUp) / totalAssets) * 100)
        : 100;

    return NextResponse.json({
      status: "success",
      timestamp: new Date().toISOString(),
      isDemoMode: auth.isDemoMode,
      primary: primaryDetails,
      secondaries,
      metadataAuthority: {
        engine: auth.isDemoMode ? "Local Development Mode" : "Supabase PostgreSQL",
        totalAssets,
        totalAssetBytes,
        coverageBreakdown: {
          totalAssets,
          ...coverageCounts,
        },
        drReadinessPercent,
        jobs: {
          pending: pendingJobsCount,
          failed: failedJobsCount,
        },
      },
      infrastructurePolicies: {
        budgetStrategy: "Zero-cost Always Free optimization",
        ociBlockVolumePolicy: "Up to 200 GB Always Free allocation. Note: Subject to OCI compute idle reclamation rules.",
        ociObjectStoragePolicy: "20 GB Always Free tier.",
        cloudflareR2Policy: "10 GB free tier with zero egress costs.",
        guaranteeNotice: "Free tier availability is governed by cloud provider terms and quotas.",
      },
    });
  } catch (err) {
    return safeErrorResponse(err, "Failed to compute storage capacity metrics.");
  }
}

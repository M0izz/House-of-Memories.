import { NextResponse } from "next/server";
import { z } from "zod";
import {
  fetchLocationById,
  updateLocationRecord,
  deleteLocationRecord,
} from "@/lib/repositories/location-repository";
import {
  requireAuthSpace,
  readJsonBodyWithLimit,
  isValidRecordId,
  safeErrorResponse,
} from "@/lib/api-security";

const UpdateLocationSchema = z.object({
  name: z.string().trim().min(1, "Location name cannot be empty").max(120).optional(),
  latitude: z.number().min(-90.0).max(90.0).optional(),
  longitude: z.number().min(-180.0).max(180.0).optional(),
  address: z.string().trim().max(300).optional().nullable(),
  city: z.string().trim().max(100).optional().nullable(),
  region: z.string().trim().max(100).optional().nullable(),
  country: z.string().trim().max(100).optional().nullable(),
  description: z.string().trim().max(2000).optional().nullable(),
  memoryIds: z.array(z.string().min(1).max(100)).max(50).optional(),
});

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await requireAuthSpace({ requireSpace: true });
    if (!authCheck.ok) return authCheck.response;

    const { id } = await params;
    if (!isValidRecordId(id, authCheck.auth.isDemoMode)) {
      return NextResponse.json(
        { error: "Invalid location identifier." },
        { status: 400 }
      );
    }

    const location = await fetchLocationById(id);

    if (!location) {
      return NextResponse.json(
        { error: "Location not found in accessible memory space." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      location,
    });
  } catch (error) {
    return safeErrorResponse(error, "Failed to fetch location.");
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await requireAuthSpace({ requireSpace: true });
    if (!authCheck.ok) return authCheck.response;

    const { id } = await params;
    if (!isValidRecordId(id, authCheck.auth.isDemoMode)) {
      return NextResponse.json(
        { error: "Invalid location identifier." },
        { status: 400 }
      );
    }

    const body = await readJsonBodyWithLimit(request);
    const validated = UpdateLocationSchema.safeParse(body);

    if (!validated.success) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: validated.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    if (validated.data.memoryIds) {
      for (const memId of validated.data.memoryIds) {
        if (!isValidRecordId(memId, authCheck.auth.isDemoMode)) {
          return NextResponse.json(
            { error: "Invalid memory identifier in linked memories." },
            { status: 400 }
          );
        }
      }
    }

    const { location, isDemoMode } = await updateLocationRecord(id, validated.data);

    return NextResponse.json({
      success: true,
      location,
      isDemoMode,
    });
  } catch (error) {
    return safeErrorResponse(error, "Failed to update location.");
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await requireAuthSpace({ requireSpace: true });
    if (!authCheck.ok) return authCheck.response;

    const { id } = await params;
    if (!isValidRecordId(id, authCheck.auth.isDemoMode)) {
      return NextResponse.json(
        { error: "Invalid location identifier." },
        { status: 400 }
      );
    }

    const existing = await fetchLocationById(id);
    if (!existing) {
      return NextResponse.json(
        { error: "Location not found in accessible memory space." },
        { status: 404 }
      );
    }

    const result = await deleteLocationRecord(id);

    return NextResponse.json({
      success: true,
      message: "Location pin removed successfully. Associated memories remain safely preserved.",
      isDemoMode: result.isDemoMode,
    });
  } catch (error) {
    return safeErrorResponse(error, "Failed to delete location pin.");
  }
}

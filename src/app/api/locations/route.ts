import { NextResponse } from "next/server";
import { z } from "zod";
import {
  fetchLocations,
  createLocationRecord,
} from "@/lib/repositories/location-repository";
import {
  requireAuthSpace,
  readJsonBodyWithLimit,
  isValidRecordId,
  safeErrorResponse,
} from "@/lib/api-security";

const CreateLocationSchema = z.object({
  name: z.string().trim().min(1, "Location name is required").max(120, "Location name must not exceed 120 characters"),
  latitude: z.number().min(-90.0, "Latitude must be between -90 and 90").max(90.0, "Latitude must be between -90 and 90"),
  longitude: z.number().min(-180.0, "Longitude must be between -180 and 180").max(180.0, "Longitude must be between -180 and 180"),
  address: z.string().trim().max(300, "Address must not exceed 300 characters").optional().nullable(),
  city: z.string().trim().max(100, "City must not exceed 100 characters").optional().nullable(),
  region: z.string().trim().max(100, "Region must not exceed 100 characters").optional().nullable(),
  country: z.string().trim().max(100, "Country must not exceed 100 characters").optional().nullable(),
  description: z.string().trim().max(2000, "Description must not exceed 2000 characters").optional().nullable(),
  memoryIds: z.array(z.string().min(1).max(100)).max(50, "Cannot link more than 50 memories at once").optional(),
});

export async function GET(request: Request) {
  try {
    const authCheck = await requireAuthSpace({ requireSpace: false });
    if (!authCheck.ok) return authCheck.response;

    const { auth } = authCheck;
    if (!auth.spaceId && !auth.isDemoMode) {
      return NextResponse.json(
        {
          success: true,
          locations: [],
          totalLocations: 0,
          unassignedSpace: true,
          message: "No memory space assigned to user.",
        },
        { status: 200 }
      );
    }

    const { searchParams } = new URL(request.url);
    const search = searchParams.get("search")?.trim().slice(0, 100) || undefined;
    const isDemo = searchParams.get("demo") === "true";

    const result = await fetchLocations({ search, isDemo });

    return NextResponse.json({
      success: true,
      locations: result.locations,
      totalLocations: result.locations.length,
      isDemoMode: result.isDemoMode,
    });
  } catch (error) {
    return safeErrorResponse(error, "Failed to fetch locations.");
  }
}

export async function POST(request: Request) {
  try {
    const authCheck = await requireAuthSpace({ requireSpace: true });
    if (!authCheck.ok) return authCheck.response;

    const body = await readJsonBodyWithLimit(request);
    const validated = CreateLocationSchema.safeParse(body);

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

    const { location, isDemoMode } = await createLocationRecord({
      name: validated.data.name,
      latitude: validated.data.latitude,
      longitude: validated.data.longitude,
      address: validated.data.address,
      city: validated.data.city,
      region: validated.data.region,
      country: validated.data.country,
      description: validated.data.description,
      memoryIds: validated.data.memoryIds,
    });

    return NextResponse.json(
      {
        success: true,
        location,
        isDemoMode,
      },
      { status: 201 }
    );
  } catch (error) {
    return safeErrorResponse(error, "Failed to create location.");
  }
}

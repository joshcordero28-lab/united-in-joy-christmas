import { NextResponse } from "next/server";
import { GUIDE_LAST_UPDATED, guidesForRole } from "@/content/guide";
import { tryRequireValidStaffSession } from "@/lib/staff-session";
import { isEventArchived } from "@/lib/event-archive";

export const dynamic = "force-dynamic";

/**
 * Role-checked guide payload. STAFF never receives organizer documents.
 * Unauthenticated → 401 with no content body beyond a generic error.
 */
export async function GET() {
  const staff = await tryRequireValidStaffSession(
    (await isEventArchived()) ? ["ORGANIZER"] : ["ORGANIZER", "STAFF"],
  );
  if (!staff) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const guides = guidesForRole(staff.role);
  return NextResponse.json({
    role: staff.role,
    lastUpdated: GUIDE_LAST_UPDATED,
    guideIds: guides.map((g) => g.id),
    guides,
  });
}

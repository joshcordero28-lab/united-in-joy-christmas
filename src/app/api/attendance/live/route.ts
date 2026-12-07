import { NextResponse } from "next/server";
import { getAttendanceLiveSnapshot } from "@/lib/attendance-live";
import { requireValidStaffSession } from "@/lib/staff-session";

/**
 * Short-polling attendance snapshot for staff + organizer dashboards.
 * Prefer polling (~2–3s) over websockets for this host.
 */
export async function GET() {
  try {
    try {
      await requireValidStaffSession(["ORGANIZER", "STAFF"]);
    } catch (err) {
      if (err instanceof Error && err.message === "FORBIDDEN") {
        return NextResponse.json({ error: "Forbidden." }, { status: 403 });
      }
      return NextResponse.json({ error: "Staff login required." }, { status: 401 });
    }

    const snapshot = await getAttendanceLiveSnapshot(25);
    return NextResponse.json(snapshot, {
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("attendance live failed", err);
    return NextResponse.json({ error: "Failed to load attendance." }, { status: 500 });
  }
}

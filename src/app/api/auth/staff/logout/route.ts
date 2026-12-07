import { NextResponse } from "next/server";
import { getStaffSession } from "@/lib/session";
import { writeAudit } from "@/lib/audit";
import { revokeStaffDeviceSession } from "@/lib/staff-session";

export async function POST() {
  const session = await getStaffSession();
  if (session.isLoggedIn && session.staffId) {
    if (session.sessionId) {
      await revokeStaffDeviceSession(session.sessionId, "logout").catch(() => undefined);
    }
    await writeAudit({
      actorId: session.staffId,
      actorLabel: session.username,
      action: "staff.logout",
      entityType: session.sessionId ? "StaffSession" : undefined,
      entityId: session.sessionId,
    }).catch(() => undefined);
  }
  session.destroy();
  return NextResponse.json({ ok: true });
}

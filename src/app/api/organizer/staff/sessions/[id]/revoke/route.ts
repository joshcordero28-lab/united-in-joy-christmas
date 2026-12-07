import { NextResponse } from "next/server";
import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import {
  requireValidStaffSession,
  revokeStaffDeviceSession,
} from "@/lib/staff-session";
import { prisma } from "@/lib/db";

const schema = z.object({
  reason: z.string().trim().max(200).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    let session;
    try {
      session = await requireValidStaffSession(["ORGANIZER"]);
    } catch (err) {
      if (err instanceof Error && err.message === "FORBIDDEN") {
        return NextResponse.json({ error: "Organizer only." }, { status: 403 });
      }
      return NextResponse.json({ error: "Staff login required." }, { status: 401 });
    }

    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));
    const parsed = schema.safeParse(body);
    const reason = parsed.success
      ? parsed.data.reason || "organizer_revoke"
      : "organizer_revoke";

    const target = await prisma.staffSession.findUnique({
      where: { id },
      include: {
        staffAccount: { select: { username: true, displayName: true } },
      },
    });
    if (!target) {
      return NextResponse.json({ error: "Session not found." }, { status: 404 });
    }
    if (target.revokedAt) {
      return NextResponse.json({ ok: true, alreadyRevoked: true });
    }

    await revokeStaffDeviceSession(id, reason);

    await writeAudit({
      actorId: session.staffId,
      actorLabel: session.username,
      action: "staff.session_revoked",
      entityType: "StaffSession",
      entityId: id,
      detail: `account=${target.staffAccount.username};station=${target.deviceLabel || ""};reason=${reason}`,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("session revoke failed", err);
    return NextResponse.json({ error: "Failed to revoke session." }, { status: 500 });
  }
}

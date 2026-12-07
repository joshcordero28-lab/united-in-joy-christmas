import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getStaffSession } from "@/lib/session";
import {
  requireValidStaffSession,
  tryRequireValidStaffSession,
} from "@/lib/staff-session";

export async function GET() {
  const staff = await tryRequireValidStaffSession(["ORGANIZER", "STAFF"]);
  if (!staff) {
    return NextResponse.json({ loggedIn: false }, { status: 401 });
  }
  return NextResponse.json({
    loggedIn: true,
    role: staff.role,
    displayName: staff.displayName,
    username: staff.username,
    sessionId: staff.sessionId,
    stationId: staff.stationId,
  });
}

const patchSchema = z.object({
  stationId: z.string().trim().min(1).max(80),
});

/** Update this device's station/device label. */
export async function PATCH(request: Request) {
  try {
    const staff = await requireValidStaffSession(["ORGANIZER", "STAFF"]);
    const body = await request.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "stationId required." }, { status: 400 });
    }

    await prisma.staffSession.update({
      where: { id: staff.sessionId },
      data: { deviceLabel: parsed.data.stationId },
    });

    const session = await getStaffSession();
    session.stationId = parsed.data.stationId;
    await session.save();

    return NextResponse.json({ ok: true, stationId: parsed.data.stationId });
  } catch (err) {
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "Staff login required." }, { status: 401 });
    }
    if (err instanceof Error && err.message === "FORBIDDEN") {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }
    console.error("staff me patch failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

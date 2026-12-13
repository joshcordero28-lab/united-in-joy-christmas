import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireValidStaffSession } from "@/lib/staff-session";
import { writeAudit } from "@/lib/audit";
import { invalidatePublicRaffleSnapshot } from "@/lib/raffle";
import { rejectIfArchiveReadOnly } from "@/lib/event-archive";

const createSchema = z.object({
  attendeeId: z.string().min(1),
  reason: z.string().trim().min(3).max(500),
});

export async function POST(request: Request) {
    const archiveBlock = await rejectIfArchiveReadOnly();
    if (archiveBlock) return archiveBlock;
  try {
    let session;
    try {
      session = await requireValidStaffSession(["ORGANIZER"]);
    } catch {
      return NextResponse.json({ error: "Organizer only." }, { status: 403 });
    }

    const parsed = createSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Attendee and reason (min 3 chars) required." },
        { status: 400 },
      );
    }

    const attendee = await prisma.attendee.findUnique({
      where: { id: parsed.data.attendeeId },
      select: { id: true, fullName: true },
    });
    if (!attendee) {
      return NextResponse.json({ error: "Guest not found." }, { status: 404 });
    }

    const row = await prisma.raffleExclusion.upsert({
      where: { attendeeId: attendee.id },
      create: {
        attendeeId: attendee.id,
        reason: parsed.data.reason,
        createdById: session.staffId,
      },
      update: {
        reason: parsed.data.reason,
        createdById: session.staffId,
      },
    });

    invalidatePublicRaffleSnapshot();

    await writeAudit({
      actorId: session.staffId,
      actorLabel: session.username,
      action: "raffle.exclusion.add",
      entityType: "RaffleExclusion",
      entityId: row.id,
      detail: `attendeeId=${attendee.id}; reason=${parsed.data.reason.slice(0, 200)}`,
    });

    return NextResponse.json({
      exclusion: {
        id: row.id,
        attendeeId: attendee.id,
        fullName: attendee.fullName,
        reason: row.reason,
        createdAt: row.createdAt.toISOString(),
      },
    });
  } catch (err) {
    console.error("raffle exclusion create failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

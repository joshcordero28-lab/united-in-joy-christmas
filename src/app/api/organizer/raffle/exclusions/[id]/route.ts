import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireValidStaffSession } from "@/lib/staff-session";
import { writeAudit } from "@/lib/audit";
import { invalidatePublicRaffleSnapshot } from "@/lib/raffle";
import { rejectIfArchiveReadOnly } from "@/lib/event-archive";

type Params = { params: Promise<{ id: string }> };

export async function DELETE(_request: Request, { params }: Params) {
    const archiveBlock = await rejectIfArchiveReadOnly();
    if (archiveBlock) return archiveBlock;
  try {
    let session;
    try {
      session = await requireValidStaffSession(["ORGANIZER"]);
    } catch {
      return NextResponse.json({ error: "Organizer only." }, { status: 403 });
    }

    const { id } = await params;
    const existing = await prisma.raffleExclusion.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "Exclusion not found." }, { status: 404 });
    }

    await prisma.raffleExclusion.delete({ where: { id } });
    invalidatePublicRaffleSnapshot();
    await writeAudit({
      actorId: session.staffId,
      actorLabel: session.username,
      action: "raffle.exclusion.remove",
      entityType: "RaffleExclusion",
      entityId: id,
      detail: `attendeeId=${existing.attendeeId}`,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("raffle exclusion delete failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

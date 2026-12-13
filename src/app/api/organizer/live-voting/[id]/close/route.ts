import { NextResponse } from "next/server";
import { LivePollStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireValidStaffSession } from "@/lib/staff-session";
import { writeAudit } from "@/lib/audit";
import {
  buildOrganizerPollView,
  ensureLivePollClosedIfExpired,
  lockLivePollRow,
} from "@/lib/live-voting";
import { rejectIfArchiveReadOnly } from "@/lib/event-archive";

type Params = { params: Promise<{ id: string }> };

export async function POST(_request: Request, { params }: Params) {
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
    const poll = await ensureLivePollClosedIfExpired(id);
    if (!poll) {
      return NextResponse.json({ error: "Poll not found." }, { status: 404 });
    }

    if (poll.status === LivePollStatus.DRAFT) {
      return NextResponse.json(
        { error: "Draft polls have not started yet." },
        { status: 409 },
      );
    }
    if (poll.status === LivePollStatus.CLOSED) {
      return NextResponse.json({ poll: await buildOrganizerPollView(poll) });
    }

    const updated = await prisma.$transaction(async (tx) => {
      await lockLivePollRow(tx, id);
      // Stamp the close after the lock so in-flight votes that already committed
      // are not recorded as later than closesAt.
      const now = new Date();
      const fresh = await tx.livePoll.findUnique({
        where: { id },
        include: {
          choices: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
        },
      });
      if (!fresh) return null;
      if (fresh.status !== LivePollStatus.OPEN) return { poll: fresh, now };
      const poll = await tx.livePoll.update({
        where: { id },
        data: {
          status: LivePollStatus.CLOSED,
          closesAt: now,
        },
        include: {
          choices: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
        },
      });
      return { poll, now };
    });
    if (!updated) {
      return NextResponse.json({ error: "Poll not found." }, { status: 404 });
    }

    await writeAudit({
      actorId: session.staffId,
      actorLabel: session.username,
      action: "live_poll.close",
      entityType: "LivePoll",
      entityId: updated.poll.id,
      detail: `closedAt=${updated.now.toISOString()}; early=true`,
    });

    return NextResponse.json({ poll: await buildOrganizerPollView(updated.poll, updated.now) });
  } catch (err) {
    console.error("live-voting close failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

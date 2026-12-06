import { NextResponse } from "next/server";
import { LivePollStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getStaffSession, requireStaff } from "@/lib/session";
import { writeAudit } from "@/lib/audit";
import {
  buildOrganizerPollView,
  ensureLivePollClosedIfExpired,
} from "@/lib/live-voting";

type Params = { params: Promise<{ id: string }> };

export async function POST(_request: Request, { params }: Params) {
  try {
    const session = await getStaffSession();
    try {
      requireStaff(session, ["ORGANIZER"]);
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

    const now = new Date();
    const updated = await prisma.livePoll.update({
      where: { id },
      data: {
        status: LivePollStatus.CLOSED,
        closesAt: now,
      },
      include: {
        choices: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
      },
    });

    await writeAudit({
      actorId: session.staffId,
      actorLabel: session.username,
      action: "live_poll.close",
      entityType: "LivePoll",
      entityId: updated.id,
      detail: `closedAt=${now.toISOString()}; early=true`,
    });

    return NextResponse.json({ poll: await buildOrganizerPollView(updated, now) });
  } catch (err) {
    console.error("live-voting close failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

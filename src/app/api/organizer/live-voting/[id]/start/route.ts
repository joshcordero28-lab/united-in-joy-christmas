import { NextResponse } from "next/server";
import { LivePollStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireValidStaffSession } from "@/lib/staff-session";
import { writeAudit } from "@/lib/audit";
import { buildOrganizerPollView, lockLivePollRow } from "@/lib/live-voting";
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
    const poll = await prisma.livePoll.findUnique({
      where: { id },
      include: {
        choices: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
      },
    });
    if (!poll) {
      return NextResponse.json({ error: "Poll not found." }, { status: 404 });
    }
    if (poll.status !== LivePollStatus.DRAFT) {
      return NextResponse.json(
        { error: "Only draft polls can be started." },
        { status: 409 },
      );
    }
    if (poll.choices.length < 2) {
      return NextResponse.json(
        { error: "Add at least two choices before starting." },
        { status: 400 },
      );
    }
    if (poll.durationSeconds < 5) {
      return NextResponse.json(
        { error: "Duration must be at least 5 seconds." },
        { status: 400 },
      );
    }

    const started = await prisma.$transaction(async (tx) => {
      await lockLivePollRow(tx, id);
      const fresh = await tx.livePoll.findUnique({
        where: { id },
        include: {
          choices: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
        },
      });
      if (!fresh) return { error: "Poll not found.", status: 404 as const };
      if (fresh.status !== LivePollStatus.DRAFT) {
        return { error: "Only draft polls can be started.", status: 409 as const };
      }
      if (fresh.choices.length < 2) {
        return { error: "Add at least two choices before starting.", status: 400 as const };
      }
      if (fresh.durationSeconds < 5) {
        return { error: "Duration must be at least 5 seconds.", status: 400 as const };
      }
      const opensAt = new Date();
      const closesAt = new Date(opensAt.getTime() + fresh.durationSeconds * 1000);
      const updated = await tx.livePoll.update({
        where: { id },
        data: {
          status: LivePollStatus.OPEN,
          opensAt,
          closesAt,
        },
        include: {
          choices: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
        },
      });
      return { updated, opensAt, closesAt };
    });
    if ("error" in started) {
      return NextResponse.json({ error: started.error }, { status: started.status });
    }
    const { updated, opensAt, closesAt } = started;

    await writeAudit({
      actorId: session.staffId,
      actorLabel: session.username,
      action: "live_poll.start",
      entityType: "LivePoll",
      entityId: updated.id,
      detail: `opensAt=${opensAt.toISOString()}; closesAt=${closesAt.toISOString()}; duration=${updated.durationSeconds}s`,
    });

    return NextResponse.json({ poll: await buildOrganizerPollView(updated, opensAt) });
  } catch (err) {
    console.error("live-voting start failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

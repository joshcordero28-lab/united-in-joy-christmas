import { NextResponse } from "next/server";
import { LivePollStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getStaffSession, requireStaff } from "@/lib/session";
import { writeAudit } from "@/lib/audit";
import { buildOrganizerPollView } from "@/lib/live-voting";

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

    const opensAt = new Date();
    const closesAt = new Date(opensAt.getTime() + poll.durationSeconds * 1000);

    const updated = await prisma.livePoll.update({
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

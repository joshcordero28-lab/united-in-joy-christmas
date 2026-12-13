import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireValidStaffSession } from "@/lib/staff-session";
import { writeAudit } from "@/lib/audit";
import {
  buildOrganizerPollView,
  generateLivePollPublicId,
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
    const source = await prisma.livePoll.findUnique({
      where: { id },
      include: {
        choices: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
      },
    });
    if (!source) {
      return NextResponse.json({ error: "Poll not found." }, { status: 404 });
    }

    const title = source.title.startsWith("Copy of ")
      ? source.title
      : `Copy of ${source.title}`;

    const poll = await prisma.livePoll.create({
      data: {
        publicId: generateLivePollPublicId(),
        title: title.slice(0, 120),
        durationSeconds: source.durationSeconds,
        status: "DRAFT",
        choices: {
          create: source.choices.map((c, index) => ({
            label: c.label,
            sortOrder: c.sortOrder ?? index,
          })),
        },
      },
      include: {
        choices: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
      },
    });

    await writeAudit({
      actorId: session.staffId,
      actorLabel: session.username,
      action: "live_poll.duplicate",
      entityType: "LivePoll",
      entityId: poll.id,
      detail: `from=${source.id}; title=${poll.title}`,
    });

    return NextResponse.json({ poll: await buildOrganizerPollView(poll) });
  } catch (err) {
    console.error("live-voting duplicate failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

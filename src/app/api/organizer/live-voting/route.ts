import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireValidStaffSession } from "@/lib/staff-session";
import { writeAudit } from "@/lib/audit";
import { isEventArchived } from "@/lib/event-archive";
import {
  buildOrganizerPollView,
  ensureLivePollClosedIfExpired,
  generateLivePollPublicId,
  LIVE_POLL_CHOICE_LABEL_MAX,
  readLivePollJson,
} from "@/lib/live-voting";
import { rejectIfArchiveReadOnly } from "@/lib/event-archive";

const createSchema = z.object({
  title: z.string().trim().min(1).max(120),
  durationSeconds: z.number().int().min(5).max(60 * 60).optional(),
  choices: z
    .array(z.string().trim().min(1).max(LIVE_POLL_CHOICE_LABEL_MAX))
    .min(0)
    .optional(),
});

function organizerOnly() {
  return NextResponse.json({ error: "Organizer only." }, { status: 403 });
}

export async function GET() {
  try {
    let session;
    try {
      session = await requireValidStaffSession(["ORGANIZER"]);
    } catch {
      return organizerOnly();
    }

    const polls = await prisma.livePoll.findMany({
      orderBy: [{ createdAt: "desc" }],
      include: {
        choices: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
      },
    });

    const archived = await isEventArchived();
    const views = [];
    for (const poll of polls) {
      const current = archived
        ? poll
        : (await ensureLivePollClosedIfExpired(poll.id)) || poll;
      views.push(await buildOrganizerPollView(current));
    }

    return NextResponse.json({ polls: views });
  } catch (err) {
    console.error("live-voting list failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

export async function POST(request: Request) {
    const archiveBlock = await rejectIfArchiveReadOnly();
    if (archiveBlock) return archiveBlock;
  try {
    let session;
    try {
      session = await requireValidStaffSession(["ORGANIZER"]);
    } catch {
      return organizerOnly();
    }

    const parsedBody = await readLivePollJson(request);
    if (!parsedBody.ok) {
      return NextResponse.json({ error: parsedBody.error }, { status: parsedBody.status });
    }
    const parsed = createSchema.safeParse(parsedBody.body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid poll." }, { status: 400 });
    }

    const durationSeconds = parsed.data.durationSeconds ?? 60;
    const labels = parsed.data.choices || [];

    const poll = await prisma.livePoll.create({
      data: {
        publicId: generateLivePollPublicId(),
        title: parsed.data.title,
        durationSeconds,
        choices: {
          create: labels.map((label, index) => ({
            label,
            sortOrder: index,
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
      action: "live_poll.create",
      entityType: "LivePoll",
      entityId: poll.id,
      detail: `title=${poll.title}; choices=${poll.choices.length}; duration=${poll.durationSeconds}s`,
    });

    return NextResponse.json({ poll: await buildOrganizerPollView(poll) });
  } catch (err) {
    console.error("live-voting create failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

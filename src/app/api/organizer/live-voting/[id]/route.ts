import { NextResponse } from "next/server";
import { z } from "zod";
import { LivePollStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireValidStaffSession } from "@/lib/staff-session";
import { writeAudit } from "@/lib/audit";
import {
  buildOrganizerPollView,
  deleteLivePollCascade,
  ensureLivePollClosedIfExpired,
  LIVE_POLL_CHOICE_LABEL_MAX,
  readLivePollJson,
} from "@/lib/live-voting";
import { isEventArchived, rejectIfArchiveReadOnly } from "@/lib/event-archive";

const choiceSchema = z.object({
  id: z.string().optional(),
  label: z.string().trim().min(1).max(LIVE_POLL_CHOICE_LABEL_MAX),
  sortOrder: z.number().int().min(0).optional(),
});

const patchSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  durationSeconds: z.number().int().min(5).max(60 * 60).optional(),
  choices: z.array(choiceSchema).min(0).optional(),
});

type Params = { params: Promise<{ id: string }> };

function organizerOnly() {
  return NextResponse.json({ error: "Organizer only." }, { status: 403 });
}

async function loadPoll(id: string) {
  return prisma.livePoll.findUnique({
    where: { id },
    include: {
      choices: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
    },
  });
}

export async function GET(_request: Request, { params }: Params) {
  try {
    let session;
    try {
      session = await requireValidStaffSession(["ORGANIZER"]);
    } catch {
      return organizerOnly();
    }

    const { id } = await params;
    const poll = (await isEventArchived())
      ? await loadPoll(id)
      : await ensureLivePollClosedIfExpired(id);
    if (!poll) {
      return NextResponse.json({ error: "Poll not found." }, { status: 404 });
    }

    return NextResponse.json({ poll: await buildOrganizerPollView(poll) });
  } catch (err) {
    console.error("live-voting get failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

export async function PATCH(request: Request, { params }: Params) {
    const archiveBlock = await rejectIfArchiveReadOnly();
    if (archiveBlock) return archiveBlock;
  try {
    let session;
    try {
      session = await requireValidStaffSession(["ORGANIZER"]);
    } catch {
      return organizerOnly();
    }

    const { id } = await params;
    const poll = await loadPoll(id);
    if (!poll) {
      return NextResponse.json({ error: "Poll not found." }, { status: 404 });
    }
    if (poll.status !== LivePollStatus.DRAFT) {
      return NextResponse.json(
        { error: "Only draft polls can be edited." },
        { status: 409 },
      );
    }

    const parsedBody = await readLivePollJson(request);
    if (!parsedBody.ok) {
      return NextResponse.json({ error: parsedBody.error }, { status: parsedBody.status });
    }
    const parsed = patchSchema.safeParse(parsedBody.body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid update." }, { status: 400 });
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (parsed.data.choices) {
        const next = parsed.data.choices;
        const keepIds = next.map((c) => c.id).filter(Boolean) as string[];
        await tx.livePollChoice.deleteMany({
          where: {
            pollId: id,
            ...(keepIds.length ? { id: { notIn: keepIds } } : {}),
          },
        });

        for (let i = 0; i < next.length; i++) {
          const choice = next[i];
          const sortOrder = choice.sortOrder ?? i;
          if (choice.id) {
            await tx.livePollChoice.updateMany({
              where: { id: choice.id, pollId: id },
              data: { label: choice.label, sortOrder },
            });
          } else {
            await tx.livePollChoice.create({
              data: {
                pollId: id,
                label: choice.label,
                sortOrder,
              },
            });
          }
        }
      }

      return tx.livePoll.update({
        where: { id },
        data: {
          ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
          ...(parsed.data.durationSeconds !== undefined
            ? { durationSeconds: parsed.data.durationSeconds }
            : {}),
        },
        include: {
          choices: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
        },
      });
    });

    await writeAudit({
      actorId: session.staffId,
      actorLabel: session.username,
      action: "live_poll.update",
      entityType: "LivePoll",
      entityId: updated.id,
      detail: `title=${updated.title}; choices=${updated.choices.length}; duration=${updated.durationSeconds}s`,
    });

    return NextResponse.json({ poll: await buildOrganizerPollView(updated) });
  } catch (err) {
    console.error("live-voting patch failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

export async function DELETE(_request: Request, { params }: Params) {
    const archiveBlock = await rejectIfArchiveReadOnly();
    if (archiveBlock) return archiveBlock;
  try {
    let session;
    try {
      session = await requireValidStaffSession(["ORGANIZER"]);
    } catch {
      return organizerOnly();
    }

    const { id } = await params;
    const ensured = await ensureLivePollClosedIfExpired(id);
    if (!ensured) {
      return NextResponse.json({ error: "Poll not found." }, { status: 404 });
    }
    if (ensured.status === LivePollStatus.OPEN) {
      return NextResponse.json(
        {
          error:
            "Close voting before deleting this poll. Active polls must be closed first.",
        },
        { status: 409 },
      );
    }

    const deleted = await deleteLivePollCascade(id);
    if (!deleted) {
      return NextResponse.json({ error: "Poll not found." }, { status: 404 });
    }
    await writeAudit({
      actorId: session.staffId,
      actorLabel: session.username,
      action: "live_poll.delete",
      entityType: "LivePoll",
      entityId: id,
      detail: `title=${ensured.title}; status=${ensured.status}`,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("live-voting delete failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

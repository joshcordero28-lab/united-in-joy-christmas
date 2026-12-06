import { NextResponse } from "next/server";
import { z } from "zod";
import { LivePollStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getVoterSession } from "@/lib/session";
import { getEventConfig } from "@/lib/event";
import { writeAudit } from "@/lib/audit";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { attendeeIsEligible } from "@/lib/vote-entitlements";
import {
  deriveLivePollPhase,
  ensureLivePollClosedIfExpiredByPublicId,
} from "@/lib/live-voting";

type Params = { params: Promise<{ slug: string }> };

const schema = z.object({
  choiceId: z.string().min(1),
});

export async function POST(request: Request, { params }: Params) {
  try {
    const { slug } = await params;
    const poll = await ensureLivePollClosedIfExpiredByPublicId(slug);
    if (!poll) {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }

    const now = new Date();
    const phase = deriveLivePollPhase(poll, now);
    if (phase !== "open") {
      return NextResponse.json(
        { error: phase === "closed" ? "Voting closed." : "Voting has not opened yet." },
        { status: 403 },
      );
    }

    const session = await getVoterSession();
    if (!session.isLoggedIn || !session.attendeeId) {
      return NextResponse.json({ error: "Voting login required." }, { status: 401 });
    }

    const ip = clientIp(request);
    const limited = await rateLimit(
      `live-vote:${session.attendeeId}:${ip}`,
      20,
      60_000,
    );
    if (!limited.ok) {
      return NextResponse.json({ error: "Too many attempts." }, { status: 429 });
    }

    const body = await request.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid vote." }, { status: 400 });
    }

    const event = await getEventConfig();

    try {
      const result = await prisma.$transaction(async (tx) => {
        // Re-read poll inside the transaction for timer / early-close races.
        const fresh = await tx.livePoll.findUnique({
          where: { id: poll.id },
          include: {
            choices: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
          },
        });
        if (!fresh) {
          return { status: 404 as const, error: "Not found." };
        }

        const txNow = new Date();
        if (
          fresh.status === LivePollStatus.OPEN &&
          fresh.closesAt &&
          txNow.getTime() >= fresh.closesAt.getTime()
        ) {
          await tx.livePoll.update({
            where: { id: fresh.id },
            data: { status: LivePollStatus.CLOSED },
          });
          return { status: 403 as const, error: "Voting closed." };
        }
        if (fresh.status !== LivePollStatus.OPEN) {
          return { status: 403 as const, error: "Voting closed." };
        }
        if (deriveLivePollPhase(fresh, txNow) !== "open") {
          return { status: 403 as const, error: "Voting closed." };
        }

        const voter = await tx.attendee.findUnique({
          where: { id: session.attendeeId },
        });
        if (
          !voter ||
          !attendeeIsEligible(voter, event.votingEnabledAfterCheckIn)
        ) {
          return {
            status: 403 as const,
            error: event.votingEnabledAfterCheckIn
              ? "Check in at the entrance first."
              : "Voter ticket invalid.",
          };
        }

        const choice = fresh.choices.find((c) => c.id === parsed.data.choiceId);
        if (!choice) {
          return { status: 400 as const, error: "Invalid choice." };
        }

        const vote = await tx.livePollVote.create({
          data: {
            pollId: fresh.id,
            choiceId: choice.id,
            voterId: voter.id,
          },
        });

        return {
          status: 200 as const,
          voteId: vote.id,
          choiceId: choice.id,
          choiceLabel: choice.label,
          voterName: voter.fullName,
        };
      });

      if (result.status !== 200) {
        return NextResponse.json({ error: result.error }, { status: result.status });
      }

      await writeAudit({
        actorLabel: result.voterName,
        action: "live_poll.vote",
        entityType: "LivePollVote",
        entityId: result.voteId,
        detail: `poll=${poll.publicId}; choice=${result.choiceLabel}`,
      });

      return NextResponse.json({
        ok: true,
        choiceId: result.choiceId,
        message: "Your vote has been counted.",
      });
    } catch (e: unknown) {
      const code =
        typeof e === "object" && e && "code" in e ? (e as { code: string }).code : "";
      if (code === "P2002") {
        return NextResponse.json(
          { error: "You already voted in this poll." },
          { status: 409 },
        );
      }
      throw e;
    }
  } catch (err) {
    console.error("live-voting vote failed", err);
    return NextResponse.json({ error: "Vote failed." }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import { z } from "zod";
import { LivePollStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getVoterSession } from "@/lib/session";
import { getEventConfig } from "@/lib/event";
import { writeAudit } from "@/lib/audit";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import {
  LIVE_VOTE_MAX_PER_POLL,
  LIVE_VOTE_PER_MIN,
  RATE_WINDOW_MS,
} from "@/lib/event-limits";
import { attendeeIsEligible } from "@/lib/vote-entitlements";
import { getExistingLiveDeviceToken } from "@/lib/live-device-session";
import {
  deriveLivePollPhase,
  ensureLivePollClosedIfExpiredByPublicId,
  lockLivePollRow,
} from "@/lib/live-voting";
import { rejectIfPublicClosed } from "@/lib/event-archive";

type Params = { params: Promise<{ slug: string }> };

const schema = z.object({
  choiceId: z.string().min(1),
});

/**
 * Cast a live poll vote.
 * - No Private Guest Code required (venue QR is the gate).
 * - Always binds to an httpOnly device token for this poll (one vote per browser/device).
 * - If a verified voter session already exists, also bind voterId so that identity
 *   cannot vote again from another phone while the session is present.
 * - IP rate limit is generous for a shared venue Wi‑Fi (300 guests + retries).
 */
export async function POST(request: Request, { params }: Params) {
    const archiveBlock = await rejectIfPublicClosed();
    if (archiveBlock) return archiveBlock;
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

    // Shared-network limit: 300 guests plus retries and bursts on one Wi‑Fi.
    // Not a one-vote-per-IP rule.
    const ip = clientIp(request);
    const limited = await rateLimit(`live-vote-ip:${ip}`, LIVE_VOTE_PER_MIN, RATE_WINDOW_MS);
    if (!limited.ok) {
      return NextResponse.json({ error: "Too many attempts." }, { status: 429 });
    }

    const body = await request.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid vote." }, { status: 400 });
    }

    const device = await getExistingLiveDeviceToken(poll.publicId);
    if (!device) {
      return NextResponse.json(
        { error: "Open the voting page first, then try again." },
        { status: 401 },
      );
    }
    const { tokenHash } = device;

    const session = await getVoterSession();
    let verifiedVoterId: string | null = null;
    let verifiedName: string | null = null;
    if (session.isLoggedIn && session.attendeeId) {
      const event = await getEventConfig();
      const attendee = await prisma.attendee.findUnique({
        where: { id: session.attendeeId },
        select: {
          id: true,
          fullName: true,
          status: true,
          checkedInAt: true,
        },
      });
      // Only use a verified session when the attendee is still eligible —
      // otherwise fall back to anonymous device voting (do not block the ballot).
      if (attendee && attendeeIsEligible(attendee, event.votingEnabledAfterCheckIn)) {
        verifiedVoterId = attendee.id;
        verifiedName = attendee.fullName;
      }
    }

    try {
      const result = await prisma.$transaction(async (tx) => {
        await lockLivePollRow(tx, poll.id);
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
          await tx.livePoll.updateMany({
            where: { id: fresh.id, status: LivePollStatus.OPEN },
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
        // Deadline is authoritative even if a reader has not flipped status yet.
        if (fresh.closesAt && txNow.getTime() >= fresh.closesAt.getTime()) {
          return { status: 403 as const, error: "Voting closed." };
        }

        const choice = fresh.choices.find((c) => c.id === parsed.data.choiceId);
        if (!choice) {
          return { status: 400 as const, error: "Invalid choice." };
        }

        // Pre-check for clearer 409s (unique constraints still enforce atomically).
        const existingDevice = await tx.livePollVote.findUnique({
          where: {
            pollId_deviceTokenHash: {
              pollId: fresh.id,
              deviceTokenHash: tokenHash,
            },
          },
          select: { id: true },
        });
        if (existingDevice) {
          return { status: 409 as const, error: "You already voted in this poll." };
        }

        if (verifiedVoterId) {
          const existingVoter = await tx.livePollVote.findFirst({
            where: { pollId: fresh.id, voterId: verifiedVoterId },
            select: { id: true },
          });
          if (existingVoter) {
            return { status: 409 as const, error: "You already voted in this poll." };
          }
        }

        const voteCount = await tx.livePollVote.count({
          where: { pollId: fresh.id },
        });
        if (voteCount >= LIVE_VOTE_MAX_PER_POLL) {
          return { status: 429 as const, error: "Voting is full for this poll." };
        }

        const vote = await tx.livePollVote.create({
          data: {
            pollId: fresh.id,
            choiceId: choice.id,
            voterId: verifiedVoterId,
            deviceTokenHash: tokenHash,
          },
        });

        return {
          status: 200 as const,
          voteId: vote.id,
          choiceId: choice.id,
          choiceLabel: choice.label,
          actorLabel: verifiedName || "live-device",
        };
      });

      if (result.status !== 200) {
        return NextResponse.json({ error: result.error }, { status: result.status });
      }

      await writeAudit({
        actorLabel: result.actorLabel,
        action: "live_poll.vote",
        entityType: "LivePollVote",
        entityId: result.voteId,
        detail: `poll=${poll.publicId}; choice=${result.choiceLabel}; verified=${Boolean(verifiedVoterId)}`,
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

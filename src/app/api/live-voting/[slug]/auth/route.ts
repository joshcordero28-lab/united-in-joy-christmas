import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getVoterSession } from "@/lib/session";
import { getEventConfig } from "@/lib/event";
import { attendeeIsEligible } from "@/lib/vote-entitlements";
import { ensureLiveDeviceToken } from "@/lib/live-device-session";
import { ensureLivePollClosedIfExpiredByPublicId } from "@/lib/live-voting";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { LIVE_AUTH_PER_MIN, RATE_WINDOW_MS } from "@/lib/event-limits";
import { rejectIfPublicClosed } from "@/lib/event-archive";

type Params = { params: Promise<{ slug: string }> };

/**
 * Ensure the live-device cookie exists and report whether this browser / verified
 * session has already voted. No Private Guest Code — QR/link is enough.
 */
export async function GET(request: Request, { params }: Params) {
    const archiveBlock = await rejectIfPublicClosed();
    if (archiveBlock) return archiveBlock;
  try {
    const limited = await rateLimit(
      `live-auth:${clientIp(request)}`,
      LIVE_AUTH_PER_MIN,
      RATE_WINDOW_MS,
    );
    if (!limited.ok) {
      return NextResponse.json(
        { error: "Too many attempts." },
        { status: 429, headers: { "Retry-After": String(limited.retryAfterSeconds) } },
      );
    }

    const { slug } = await params;
    const poll = await ensureLivePollClosedIfExpiredByPublicId(slug);
    if (!poll) {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }

    const { tokenHash } = await ensureLiveDeviceToken(poll.publicId);

    const session = await getVoterSession();
    let verifiedVoterId: string | null = null;
    let fullName: string | null = null;
    if (session.isLoggedIn && session.attendeeId) {
      const event = await getEventConfig();
      const attendee = await prisma.attendee.findUnique({
        where: { id: session.attendeeId },
        select: { id: true, fullName: true, status: true, checkedInAt: true },
      });
      if (attendee && attendeeIsEligible(attendee, event.votingEnabledAfterCheckIn)) {
        verifiedVoterId = attendee.id;
        fullName = attendee.fullName;
      }
    }

    const existing = await prisma.livePollVote.findFirst({
      where: {
        pollId: poll.id,
        OR: [
          { deviceTokenHash: tokenHash },
          ...(verifiedVoterId ? [{ voterId: verifiedVoterId }] : []),
        ],
      },
      select: { choiceId: true, createdAt: true },
    });

    return NextResponse.json({
      ready: true,
      verified: Boolean(verifiedVoterId),
      fullName,
      myVote: existing
        ? { choiceId: existing.choiceId, createdAt: existing.createdAt }
        : null,
    });
  } catch (err) {
    console.error("live-voting auth get failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

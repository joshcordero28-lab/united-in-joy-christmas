import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getVoterSession } from "@/lib/session";
import { getEventConfig } from "@/lib/event";
import { attendeeIsEligible } from "@/lib/vote-entitlements";
import { ensureLiveDeviceToken } from "@/lib/live-device-session";
import { ensureLivePollClosedIfExpiredByPublicId } from "@/lib/live-voting";

type Params = { params: Promise<{ slug: string }> };

/**
 * Ensure the live-device cookie exists and report whether this browser / verified
 * session has already voted. No Private Guest Code — QR/link is enough.
 */
export async function GET(_request: Request, { params }: Params) {
  try {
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

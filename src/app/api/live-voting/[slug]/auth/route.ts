import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateLiveVoter } from "@/lib/live-voting-auth";
import { ensureLivePollClosedIfExpiredByPublicId } from "@/lib/live-voting";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { getVoterSession } from "@/lib/session";
import { prisma } from "@/lib/db";
import { getEventConfig } from "@/lib/event";
import { attendeeIsEligible } from "@/lib/vote-entitlements";

type Params = { params: Promise<{ slug: string }> };

const schema = z.object({
  guestCode: z.string().min(8).max(500).optional(),
  ticketToken: z.string().min(8).max(500).optional(),
  votingCredential: z.string().min(4).max(40).optional(),
});

export async function GET(_request: Request, { params }: Params) {
  try {
    const { slug } = await params;
    const poll = await ensureLivePollClosedIfExpiredByPublicId(slug);
    if (!poll) {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }

    const session = await getVoterSession();
    if (!session.isLoggedIn || !session.attendeeId) {
      return NextResponse.json({ authenticated: false });
    }

    const event = await getEventConfig();
    const attendee = await prisma.attendee.findUnique({
      where: { id: session.attendeeId },
      select: { id: true, fullName: true, status: true, checkedInAt: true },
    });
    if (
      !attendee ||
      !attendeeIsEligible(attendee, event.votingEnabledAfterCheckIn)
    ) {
      return NextResponse.json({ authenticated: false });
    }

    const existing = await prisma.livePollVote.findUnique({
      where: {
        pollId_voterId: { pollId: poll.id, voterId: attendee.id },
      },
      select: { choiceId: true, createdAt: true },
    });

    return NextResponse.json({
      authenticated: true,
      fullName: attendee.fullName,
      myVote: existing
        ? { choiceId: existing.choiceId, createdAt: existing.createdAt }
        : null,
    });
  } catch (err) {
    console.error("live-voting auth get failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

export async function POST(request: Request, { params }: Params) {
  try {
    const { slug } = await params;
    const poll = await ensureLivePollClosedIfExpiredByPublicId(slug);
    if (!poll) {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }

    const ip = clientIp(request);
    const limited = await rateLimit(`live-voter-login:${ip}`, 15, 60_000);
    if (!limited.ok) {
      return NextResponse.json({ error: "Too many attempts." }, { status: 429 });
    }

    const body = await request.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid login details." }, { status: 400 });
    }

    const result = await authenticateLiveVoter(parsed.data);
    if (!result.ok) {
      return NextResponse.json(
        {
          error: result.error,
          ...(result.code ? { code: result.code } : {}),
          ...(result.managePath ? { managePath: result.managePath } : {}),
        },
        { status: result.status },
      );
    }

    const existing = await prisma.livePollVote.findUnique({
      where: {
        pollId_voterId: { pollId: poll.id, voterId: result.attendeeId },
      },
      select: { choiceId: true, createdAt: true },
    });

    return NextResponse.json({
      ok: true,
      fullName: result.fullName,
      myVote: existing
        ? { choiceId: existing.choiceId, createdAt: existing.createdAt }
        : null,
    });
  } catch (err) {
    console.error("live-voting auth failed", err);
    return NextResponse.json({ error: "Login failed." }, { status: 500 });
  }
}

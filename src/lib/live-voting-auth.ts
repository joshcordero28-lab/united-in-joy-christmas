import { TicketStatus } from "@prisma/client";
import { prisma } from "./db";
import { verifyVotingCredential } from "./crypto";
import { getEventConfig } from "./event";
import { isBookingRefInput, normalizeTicketNumber } from "./booking-ref";
import { extractManagerToken, parseAppTicketCredential } from "./tickets";
import { getVoterSession } from "./session";
import { attendeeIsEligible } from "./vote-entitlements";

const INVALID = "Invalid private guest code or ticket.";

export type LiveVoterAuthResult =
  | { ok: true; attendeeId: string; fullName: string }
  | {
      ok: false;
      status: number;
      error: string;
      code?: string;
      managePath?: string;
    };

/**
 * Resolve an eligible Live Voting guest from Private Guest Code / ticket token.
 * Reuses Audience Choice credential rules (opaque token bearer; group codes redirect to manage).
 * Does NOT gate on Audience Choice visibility — Live Voting is independent.
 */
export async function authenticateLiveVoter(input: {
  guestCode?: string;
  ticketToken?: string;
  votingCredential?: string;
}): Promise<LiveVoterAuthResult> {
  const guestCode = (input.guestCode || "").trim();
  const ticketRaw = (input.ticketToken || "").trim();
  const voteCode = (input.votingCredential || "").trim();
  const raw = guestCode || ticketRaw;

  if (!raw) {
    return { ok: false, status: 400, error: "Enter your Private Guest Code or ticket." };
  }

  if (isBookingRefInput(raw)) {
    return { ok: false, status: 401, error: INVALID };
  }

  const ticketNumber = normalizeTicketNumber(raw);
  if (ticketNumber) {
    if (voteCode.length < 4) {
      return {
        ok: false,
        status: 401,
        error:
          "A ticket number needs your voting code. Prefer your Private Guest Code or ticket link.",
        code: "needs_voting_code",
      };
    }
    const byNumber = await prisma.attendee.findUnique({ where: { ticketNumber } });
    return finishLiveLogin(byNumber, voteCode, { requireVoteCode: true });
  }

  const ticketToken = parseAppTicketCredential(raw);
  if (ticketToken.length >= 16) {
    const byToken = await prisma.attendee.findUnique({ where: { ticketToken } });
    if (byToken && byToken.status !== "REMOVED") {
      return finishLiveLogin(byToken, voteCode, { requireVoteCode: false });
    }
  }

  const managerToken = extractManagerToken(raw);
  if (managerToken.length >= 16) {
    const party = await prisma.registrationParty.findFirst({
      where: { managerToken },
      select: { id: true },
    });
    if (party) {
      return {
        ok: false,
        status: 403,
        error:
          "That Private Guest Code opens your group tickets, not a single voter. Use an individual attendee’s Private Guest Code.",
        code: "group_private_code",
        managePath: "/manage",
      };
    }
  }

  return { ok: false, status: 401, error: INVALID };
}

async function finishLiveLogin(
  attendee: {
    id: string;
    fullName: string;
    status: string;
    checkedInAt: Date | null;
    votingCredentialHash: string;
  } | null,
  voteCode: string,
  opts: { requireVoteCode: boolean },
): Promise<LiveVoterAuthResult> {
  if (!attendee || attendee.status !== "ISSUED") {
    return { ok: false, status: 401, error: INVALID };
  }

  const event = await getEventConfig();
  if (
    !attendeeIsEligible(
      {
        status: attendee.status as TicketStatus,
        checkedInAt: attendee.checkedInAt,
      },
      event.votingEnabledAfterCheckIn,
    )
  ) {
    return {
      ok: false,
      status: 403,
      error: event.votingEnabledAfterCheckIn
        ? "Check in at the entrance first."
        : "Voter ticket invalid.",
    };
  }

  if (opts.requireVoteCode || voteCode.length >= 4) {
    if (voteCode.length < 4) {
      return { ok: false, status: 401, error: "Invalid voting code." };
    }
    const ok = await verifyVotingCredential(voteCode, attendee.votingCredentialHash);
    if (!ok) {
      return { ok: false, status: 401, error: "Invalid voting code." };
    }
  }

  const session = await getVoterSession();
  session.attendeeId = attendee.id;
  session.attendeeName = attendee.fullName;
  session.isLoggedIn = true;
  await session.save();

  return { ok: true, attendeeId: attendee.id, fullName: attendee.fullName };
}

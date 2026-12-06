import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getStaffSession, requireStaff } from "@/lib/session";
import { getEventConfig } from "@/lib/event";
import { attendeeIsEligible } from "@/lib/vote-entitlements";
import { ticketStaffRef } from "@/lib/attendee-removal";
import {
  groupPrivateGuestCodeForParty,
  privateGuestCodeForAttendee,
} from "@/lib/private-guest-code";

function maskContact(value: string | null | undefined): string | null {
  if (!value) return null;
  const v = value.trim();
  if (v.includes("@")) {
    const [user, domain] = v.split("@");
    if (!domain) return "***";
    return `${user.slice(0, 1)}***@${domain}`;
  }
  if (v.length <= 4) return "***";
  return `${"*".repeat(Math.max(v.length - 4, 2))}${v.slice(-4)}`;
}

export async function GET(request: Request) {
  try {
    const session = await getStaffSession();
    try {
      requireStaff(session, ["ORGANIZER", "STAFF"]);
    } catch {
      return NextResponse.json({ error: "Staff login required." }, { status: 401 });
    }
    const isOrganizer = session.role === "ORGANIZER";

    const { searchParams } = new URL(request.url);
    const q = (searchParams.get("q") || "").trim();
    const status = searchParams.get("status");
    const checkedIn = searchParams.get("checkedIn");
    const includeRemoved = searchParams.get("includeRemoved") === "1";
    const event = await getEventConfig();

    const attendees = await prisma.attendee.findMany({
      where: {
        AND: [
          q
            ? {
                OR: [
                  { fullName: { contains: q, mode: "insensitive" } },
                  { email: { contains: q, mode: "insensitive" } },
                  { phone: { contains: q, mode: "insensitive" } },
                  { ticketNumber: { contains: q, mode: "insensitive" } },
                  {
                    registrationParty: {
                      managerName: { contains: q, mode: "insensitive" },
                    },
                  },
                  {
                    registrationParty: {
                      contactEmail: { contains: q, mode: "insensitive" },
                    },
                  },
                  {
                    registrationParty: {
                      contactPhone: { contains: q, mode: "insensitive" },
                    },
                  },
                  {
                    registrationParty: {
                      bookingRef: { contains: q, mode: "insensitive" },
                    },
                  },
                ],
              }
            : {},
          status
            ? { status: status as "ISSUED" | "PENDING" | "REVOKED" | "REMOVED" }
            : isOrganizer && includeRemoved
              ? {}
              : { status: { not: "REMOVED" } },
          checkedIn === "true"
            ? { checkedInAt: { not: null } }
            : checkedIn === "false"
              ? { checkedInAt: null }
              : {},
        ],
      },
      orderBy: { registeredAt: "desc" },
      take: 200,
      select: {
        id: true,
        fullName: true,
        phone: true,
        email: true,
        status: true,
        registeredAt: true,
        issuedAt: true,
        checkedInAt: true,
        checkInMethod: true,
        ticketToken: true,
        removedAt: true,
        removalReason: true,
        registrationPartyId: true,
        ticketNumber: true,
        registrationParty: {
          select: {
            id: true,
            managerName: true,
            contactPhone: true,
            contactEmail: true,
            bookingRef: true,
            // Organizer-only recovery: group Private Guest Code for Find My Ticket / Manage.
            managerToken: true,
          },
        },
        audienceVotes: {
          select: {
            id: true,
            castBy: true,
            voidedAt: true,
            group: { select: { groupName: true } },
          },
        },
        checkInEvents: {
          orderBy: { createdAt: "desc" },
          take: 3,
          select: { id: true, action: true, createdAt: true, method: true },
        },
      },
    });

    // Aggregate party-level entitlement counts for organizer view
    const partyIds = [...new Set(attendees.map((a) => a.registrationPartyId))];
    const partyMembers = await prisma.attendee.findMany({
      where: { registrationPartyId: { in: partyIds } },
      select: {
        id: true,
        fullName: true,
        ticketNumber: true,
        registrationPartyId: true,
        status: true,
        checkedInAt: true,
        checkInMethod: true,
        audienceVotes: { select: { id: true, voidedAt: true } },
      },
      orderBy: { registeredAt: "asc" },
    });

    const partyStats = new Map<
      string,
      { eligible: number; used: number; remaining: number; attendeeCount: number }
    >();
    const partyMemberLists = new Map<
      string,
      {
        id: string;
        fullName: string;
        ticketNumber: string | null;
        status: string;
        checkedInAt: Date | null;
        checkInMethod: string | null;
      }[]
    >();
    for (const m of partyMembers) {
      const cur = partyStats.get(m.registrationPartyId) || {
        eligible: 0,
        used: 0,
        remaining: 0,
        attendeeCount: 0,
      };
      // Active party size excludes soft-removed (history retained on removed rows separately).
      if (m.status !== "REMOVED") cur.attendeeCount += 1;
      const eligible = attendeeIsEligible(m, event.votingEnabledAfterCheckIn);
      if (eligible) {
        cur.eligible += 1;
        if (m.audienceVotes.some((v) => !v.voidedAt)) cur.used += 1;
        else cur.remaining += 1;
      }
      partyStats.set(m.registrationPartyId, cur);

      const list = partyMemberLists.get(m.registrationPartyId) || [];
      list.push({
        id: m.id,
        fullName: m.fullName,
        ticketNumber: m.ticketNumber,
        status: m.status,
        checkedInAt: m.checkedInAt,
        checkInMethod: m.checkInMethod,
      });
      partyMemberLists.set(m.registrationPartyId, list);
    }

    return NextResponse.json({
      attendees: attendees.map((a) => {
        const stats = partyStats.get(a.registrationPartyId);
        const activeVote = a.audienceVotes.find((v) => !v.voidedAt);
        const voidedVote = a.audienceVotes.find((v) => v.voidedAt);
        // Existing codes only — never rotate here. Soft-removed / revoked tickets are
        // not valid recovery codes (token may already be rotated on remove).
        return {
          id: a.id,
          fullName: a.fullName,
          phone: isOrganizer ? a.phone : maskContact(a.phone),
          email: isOrganizer ? a.email : maskContact(a.email),
          status: a.status,
          ticketNumber: a.ticketNumber,
          bookingRef: a.registrationParty.bookingRef,
          ticketRef: ticketStaffRef(a.ticketToken),
          /** Individual Private Guest Code (ticketToken) — Find My Ticket for this guest. Organizer only. */
          privateGuestCode: isOrganizer ? privateGuestCodeForAttendee(a) : null,
          /** Group Private Guest Code (managerToken) — Find My Ticket / Manage for the booking. Organizer only. */
          groupPrivateGuestCode: isOrganizer
            ? groupPrivateGuestCodeForParty(a.registrationParty)
            : null,
          registeredAt: a.registeredAt,
          issuedAt: a.issuedAt,
          checkedInAt: a.checkedInAt,
          checkInMethod: a.checkInMethod,
          removedAt: a.removedAt,
          removalReason: isOrganizer ? a.removalReason : null,
          partyId: a.registrationPartyId,
          managerName: a.registrationParty.managerName,
          managerPhone: isOrganizer
            ? a.registrationParty.contactPhone
            : maskContact(a.registrationParty.contactPhone),
          managerEmail: isOrganizer
            ? a.registrationParty.contactEmail
            : maskContact(a.registrationParty.contactEmail),
          partyEligible: stats?.eligible ?? 0,
          partyUsed: stats?.used ?? 0,
          partyRemaining: stats?.remaining ?? 0,
          partyAttendeeCount: stats?.attendeeCount ?? 1,
          partyMembers: (partyMemberLists.get(a.registrationPartyId) || []).map((m) => ({
            id: m.id,
            fullName: m.fullName,
            ticketNumber: m.ticketNumber,
            status: m.status,
            checkedInAt: m.checkedInAt,
            checkInMethod: m.checkInMethod,
          })),
          voteCastBy: activeVote?.castBy ?? null,
          voteGroupName: activeVote?.group.groupName ?? null,
          hasVoidedBallot: Boolean(voidedVote),
          voidedVoteGroupName: voidedVote?.group.groupName ?? null,
          recentCheckIns: a.checkInEvents,
        };
      }),
    });
  } catch (err) {
    console.error("attendees list failed", err);
    return NextResponse.json({ error: "Failed to list attendees." }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import {
  groupPrivateGuestCodeForParty,
  privateGuestCodeForAttendee,
} from "@/lib/private-guest-code";
import { requireValidStaffSession } from "@/lib/staff-session";

/** Escape CSV cells and neutralize spreadsheet formula injection (=, +, -, @, tab, CR). */
function csvEscape(value: string | number | null | undefined): string {
  let s = value == null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\n\r]/.test(s) || s.includes("'")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export async function GET(request: Request) {
  try {
    let session;
    try {
      session = await requireValidStaffSession(["ORGANIZER"]);
    } catch {
      return NextResponse.json({ error: "Organizer only." }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const type = searchParams.get("type") || "attendees";

    if (type === "attendees") {
      const rows = await prisma.attendee.findMany({
        orderBy: { fullName: "asc" },
        include: {
          registrationParty: {
            select: {
              id: true,
              managerName: true,
              contactPhone: true,
              contactEmail: true,
              bookingRef: true,
              // Organizer-only export: same Group Private Guest Code as UI / Find My Ticket.
              managerToken: true,
            },
          },
          audienceVotes: {
            select: { castBy: true, group: { select: { groupName: true } } },
          },
        },
      });
      // Keep legacy columns; add public ticket # + Private Guest Codes (same helpers as UI).
      // `id` remains the internal attendee cuid — use ticketNumber for the public Ticket ID.
      const header = [
        "id",
        "fullName",
        "phone",
        "email",
        "ticketNumber",
        "privateGuestCode",
        "groupPrivateGuestCode",
        "bookingRef",
        "status",
        "registeredAt",
        "checkedInAt",
        "checkInMethod",
        "partyId",
        "managerName",
        "managerPhone",
        "managerEmail",
        "voteGroup",
        "voteCastBy",
      ];
      const lines = [
        header.join(","),
        ...rows.map((r) => {
          const vote = r.audienceVotes[0];
          return [
            r.id,
            r.fullName,
            r.phone,
            r.email,
            r.ticketNumber || "",
            privateGuestCodeForAttendee(r) || "",
            groupPrivateGuestCodeForParty(r.registrationParty) || "",
            r.registrationParty.bookingRef || "",
            r.status,
            r.registeredAt.toISOString(),
            r.checkedInAt?.toISOString() || "",
            r.checkInMethod || "",
            r.registrationPartyId,
            r.registrationParty.managerName,
            r.registrationParty.contactPhone,
            r.registrationParty.contactEmail,
            vote?.group.groupName || "",
            vote?.castBy || "",
          ]
            .map(csvEscape)
            .join(",");
        }),
      ];
      return new NextResponse(lines.join("\n"), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="attendees.csv"',
          "Cache-Control": "private, no-store, max-age=0",
        },
      });
    }

    if (type === "votes") {
      const rows = await prisma.audienceVote.findMany({
        orderBy: { createdAt: "desc" },
        include: {
          voter: { select: { fullName: true, registrationPartyId: true } },
          group: { select: { groupName: true } },
          castByParty: { select: { managerName: true } },
        },
      });
      const lines = [
        "voteId,attendee,group,castBy,managerName,partyId,createdAt,voidedAt,voidedReason",
        ...rows.map((r) =>
          [
            r.id,
            r.voter.fullName,
            r.group.groupName,
            r.castBy,
            r.castByParty?.managerName || "",
            r.voter.registrationPartyId,
            r.createdAt.toISOString(),
            r.voidedAt?.toISOString() || "",
            r.voidedReason || "",
          ]
            .map(csvEscape)
            .join(","),
        ),
      ];
      return new NextResponse(lines.join("\n"), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="audience-votes.csv"',
          "Cache-Control": "private, no-store, max-age=0",
        },
      });
    }

    if (type === "groups" || type === "competitions") {
      const rows = await prisma.talentGroup.findMany({
        include: {
          leader: true,
          members: { include: { attendee: true } },
        },
        orderBy: [{ performanceOrder: "asc" }, { createdAt: "asc" }],
      });
      const lines = [
        "groupName,performanceTitle,talentType,status,performanceOrder,leader,members,createdAt",
        ...rows.map((r) =>
          [
            r.groupName,
            r.performanceTitle,
            r.talentType,
            r.status,
            r.performanceOrder ?? "",
            r.leader.fullName,
            r.members.map((m) => m.attendee.fullName).join("; "),
            r.createdAt.toISOString(),
          ]
            .map(csvEscape)
            .join(","),
        ),
      ];
      return new NextResponse(lines.join("\n"), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="talent-groups.csv"',
          "Cache-Control": "private, no-store, max-age=0",
        },
      });
    }

    if (type === "audit") {
      const rows = await prisma.auditLog.findMany({
        orderBy: { createdAt: "desc" },
        take: 5000,
      });
      const lines = [
        "createdAt,actor,action,entityType,entityId,detail",
        ...rows.map((r) =>
          [r.createdAt.toISOString(), r.actorLabel || "", r.action, r.entityType || "", r.entityId || "", r.detail || ""]
            .map(csvEscape)
            .join(","),
        ),
      ];
      return new NextResponse(lines.join("\n"), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="audit.csv"',
          "Cache-Control": "private, no-store, max-age=0",
        },
      });
    }

    if (type === "checkin-audit") {
      const staff = await prisma.staffAccount.findMany({
        select: { id: true, username: true, displayName: true },
      });
      const staffMap = new Map(
        staff.map((s) => [s.id, s.displayName || s.username]),
      );
      const rows = await prisma.checkInEvent.findMany({
        orderBy: { createdAt: "desc" },
        take: 10000,
        include: {
          attendee: { select: { id: true, fullName: true, ticketNumber: true } },
        },
      });
      const lines = [
        "createdAt,guestId,guestName,ticketNumber,staffAccount,stationDevice,method,result,action,note",
        ...rows.map((r) =>
          [
            r.createdAt.toISOString(),
            r.attendeeId,
            r.guestName || r.attendee.fullName,
            r.attendee.ticketNumber,
            r.staffUserId ? staffMap.get(r.staffUserId) || r.staffUserId : "",
            r.stationId || "",
            r.method || "",
            r.result || "",
            r.action,
            r.note || "",
          ]
            .map(csvEscape)
            .join(","),
        ),
      ];
      return new NextResponse(lines.join("\n"), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="checkin-audit.csv"',
          "Cache-Control": "private, no-store, max-age=0",
        },
      });
    }

    return NextResponse.json({ error: "Unknown export type." }, { status: 400 });
  } catch (err) {
    console.error("export failed", err);
    return NextResponse.json({ error: "Export failed." }, { status: 500 });
  }
}

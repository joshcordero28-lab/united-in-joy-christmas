import { NextResponse } from "next/server";
import { requireValidStaffSession } from "@/lib/staff-session";
import { listEligibleAttendees } from "@/lib/raffle";
import { prisma } from "@/lib/db";

/** Preview / search eligible participants (organizer only). */
export async function GET(request: Request) {
  try {
    try {
      await requireValidStaffSession(["ORGANIZER"]);
    } catch {
      return NextResponse.json({ error: "Organizer only." }, { status: 403 });
    }

    const url = new URL(request.url);
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const eligible = await listEligibleAttendees();

    let rows = eligible;
    if (q) {
      const extra = await prisma.attendee.findMany({
        where: {
          id: { in: eligible.map((e) => e.id) },
          OR: [
            { fullName: { contains: q, mode: "insensitive" } },
            { ticketNumber: { contains: q, mode: "insensitive" } },
          ],
        },
        select: { id: true, fullName: true, ticketNumber: true, checkedInAt: true },
        take: 50,
      });
      return NextResponse.json({
        total: eligible.length,
        attendees: extra.map((a) => ({
          id: a.id,
          fullName: a.fullName,
          ticketNumber: a.ticketNumber,
          checkedIn: Boolean(a.checkedInAt),
        })),
      });
    }

    rows = rows.slice(0, 100);
    const detail = await prisma.attendee.findMany({
      where: { id: { in: rows.map((r) => r.id) } },
      select: { id: true, fullName: true, ticketNumber: true, checkedInAt: true },
    });
    const map = new Map(detail.map((d) => [d.id, d]));

    return NextResponse.json({
      total: eligible.length,
      attendees: rows.map((r) => {
        const d = map.get(r.id);
        return {
          id: r.id,
          fullName: r.fullName,
          ticketNumber: d?.ticketNumber ?? null,
          checkedIn: Boolean(d?.checkedInAt),
        };
      }),
    });
  } catch (err) {
    console.error("raffle eligible get failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

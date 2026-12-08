import { NextResponse } from "next/server";
import { RaffleDrawStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireValidStaffSession } from "@/lib/staff-session";

export async function GET() {
  try {
    try {
      await requireValidStaffSession(["ORGANIZER"]);
    } catch {
      return NextResponse.json({ error: "Organizer only." }, { status: 403 });
    }

    const winners = await prisma.raffleDraw.findMany({
      where: { status: RaffleDrawStatus.CONFIRMED },
      orderBy: { confirmedAt: "desc" },
      include: {
        prize: true,
        winnerAttendee: {
          select: { id: true, fullName: true, ticketNumber: true },
        },
      },
    });

    return NextResponse.json({
      winners: winners.map((w) => ({
        id: w.id,
        prizeId: w.prizeId,
        prizeName: w.prize.name,
        winnerAttendeeId: w.winnerAttendeeId,
        winnerDisplayName: w.winnerDisplayName,
        ticketNumber: w.winnerAttendee.ticketNumber,
        confirmedAt: w.confirmedAt?.toISOString() ?? null,
        claimedAt: w.claimedAt?.toISOString() ?? null,
      })),
    });
  } catch (err) {
    console.error("raffle winners get failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

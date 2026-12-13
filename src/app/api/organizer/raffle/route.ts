import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireValidStaffSession } from "@/lib/staff-session";
import {
  buildOrganizerStats,
  buildPublicSnapshot,
  ensureDrawRevealedIfDue,
  ensureRaffleSettings,
  listEligibleAttendees,
  raffleLivePath,
  raffleLiveUrl,
  RAFFLE_SETTINGS_ID,
} from "@/lib/raffle";
import { RaffleDrawStatus } from "@prisma/client";
import { isEventArchived } from "@/lib/event-archive";

/** Organizer dashboard aggregate for Live Raffle. */
export async function GET() {
  try {
    try {
      await requireValidStaffSession(["ORGANIZER"]);
    } catch {
      return NextResponse.json({ error: "Organizer only." }, { status: 403 });
    }

    const archived = await isEventArchived();
    const settings = archived
      ? await prisma.raffleSettings.findUnique({ where: { id: RAFFLE_SETTINGS_ID } })
      : await ensureRaffleSettings();
    if (!settings) {
      return NextResponse.json({ error: "Raffle settings are not available." }, { status: 404 });
    }
    if (!archived && settings.activeDrawId) {
      await ensureDrawRevealedIfDue(settings.activeDrawId);
    }

    const [freshSettings, prizes, exclusions, winners, stats, eligiblePreview, publicSnap] =
      await Promise.all([
        prisma.raffleSettings.findUniqueOrThrow({ where: { id: RAFFLE_SETTINGS_ID } }),
        prisma.rafflePrize.findMany({
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        }),
        prisma.raffleExclusion.findMany({
          orderBy: { createdAt: "desc" },
          include: {
            attendee: { select: { id: true, fullName: true, status: true, checkedInAt: true } },
          },
        }),
        prisma.raffleDraw.findMany({
          where: { status: RaffleDrawStatus.CONFIRMED },
          orderBy: { confirmedAt: "desc" },
          include: {
            prize: true,
            winnerAttendee: {
              select: { id: true, fullName: true, ticketNumber: true },
            },
          },
        }),
        buildOrganizerStats(),
        listEligibleAttendees(),
        buildPublicSnapshot(),
      ]);

    const prizeViews = await Promise.all(
      prizes.map(async (p) => {
        const confirmed = await prisma.raffleDraw.count({
          where: { prizeId: p.id, status: RaffleDrawStatus.CONFIRMED },
        });
        return {
          ...p,
          confirmed,
          remaining: Math.max(0, p.quantity - confirmed),
          createdAt: p.createdAt.toISOString(),
          updatedAt: p.updatedAt.toISOString(),
        };
      }),
    );

    let activeDraw = null;
    if (freshSettings.activeDrawId) {
      const d = await prisma.raffleDraw.findUnique({
        where: { id: freshSettings.activeDrawId },
        include: {
          prize: true,
          winnerAttendee: {
            select: { id: true, fullName: true, ticketNumber: true },
          },
        },
      });
      if (d) {
        activeDraw = {
          id: d.id,
          status: d.status,
          phase: publicSnap.activeDraw?.phase ?? "waiting",
          prizeId: d.prizeId,
          prizeName: d.prize.name,
          winnerAttendeeId: d.winnerAttendeeId,
          winnerDisplayName: d.winnerDisplayName,
          winnerTicketNumber: d.winnerAttendee.ticketNumber,
          eligibleCount: d.eligibleCount,
          startedAt: d.startedAt.toISOString(),
          countdownEndsAt: d.countdownEndsAt.toISOString(),
          shuffleEndsAt: d.shuffleEndsAt.toISOString(),
          revealAt: d.revealAt.toISOString(),
          confirmedAt: d.confirmedAt?.toISOString() ?? null,
          serverNow: publicSnap.serverNow,
        };
      }
    }

    return NextResponse.json({
      settings: {
        eligibilityMode: freshSettings.eligibilityMode,
        excludePreviousWinners: freshSettings.excludePreviousWinners,
        animationDurationMs: freshSettings.animationDurationMs,
        countdownMs: freshSettings.countdownMs,
        updatedAt: freshSettings.updatedAt.toISOString(),
      },
      stats,
      prizes: prizeViews,
      exclusions: exclusions.map((e) => ({
        id: e.id,
        attendeeId: e.attendeeId,
        fullName: e.attendee.fullName,
        reason: e.reason,
        status: e.attendee.status,
        checkedIn: Boolean(e.attendee.checkedInAt),
        createdAt: e.createdAt.toISOString(),
      })),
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
      activeDraw,
      eligiblePreview: eligiblePreview.slice(0, 100).map((a) => ({
        id: a.id,
        fullName: a.fullName,
      })),
      eligibleTotal: eligiblePreview.length,
      livePath: raffleLivePath(),
      liveUrl: raffleLiveUrl(),
      serverNow: publicSnap.serverNow,
    });
  } catch (err) {
    console.error("organizer raffle get failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

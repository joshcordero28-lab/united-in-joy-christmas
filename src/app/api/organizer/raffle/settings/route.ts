import { NextResponse } from "next/server";
import { RaffleEligibilityMode } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireValidStaffSession } from "@/lib/staff-session";
import { writeAudit } from "@/lib/audit";
import {
  clampAnimationDurationMs,
  clampCountdownMs,
  ensureRaffleSettings,
  invalidatePublicRaffleSnapshot,
  RAFFLE_SETTINGS_ID,
} from "@/lib/raffle";
import { rejectIfArchiveReadOnly } from "@/lib/event-archive";

const bodySchema = z.object({
  eligibilityMode: z.enum(["ALL_REGISTERED", "CHECKED_IN_ONLY"]).optional(),
  excludePreviousWinners: z.boolean().optional(),
  animationDurationMs: z.number().int().optional(),
  countdownMs: z.number().int().optional(),
});

export async function PATCH(request: Request) {
    const archiveBlock = await rejectIfArchiveReadOnly();
    if (archiveBlock) return archiveBlock;
  try {
    let session;
    try {
      session = await requireValidStaffSession(["ORGANIZER"]);
    } catch {
      return NextResponse.json({ error: "Organizer only." }, { status: 403 });
    }

    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid settings." }, { status: 400 });
    }

    await ensureRaffleSettings();
    const current = await prisma.raffleSettings.findUniqueOrThrow({
      where: { id: RAFFLE_SETTINGS_ID },
    });

    const animationDurationMs =
      parsed.data.animationDurationMs != null
        ? clampAnimationDurationMs(parsed.data.animationDurationMs)
        : current.animationDurationMs;
    const countdownMs =
      parsed.data.countdownMs != null
        ? clampCountdownMs(parsed.data.countdownMs, animationDurationMs)
        : clampCountdownMs(current.countdownMs, animationDurationMs);

    const updated = await prisma.raffleSettings.update({
      where: { id: RAFFLE_SETTINGS_ID },
      data: {
        eligibilityMode:
          (parsed.data.eligibilityMode as RaffleEligibilityMode | undefined) ??
          undefined,
        excludePreviousWinners: parsed.data.excludePreviousWinners,
        animationDurationMs,
        countdownMs,
      },
    });

    invalidatePublicRaffleSnapshot();

    await writeAudit({
      actorId: session.staffId,
      actorLabel: session.username,
      action: "raffle.settings.update",
      entityType: "RaffleSettings",
      entityId: RAFFLE_SETTINGS_ID,
      detail: JSON.stringify({
        eligibilityMode: updated.eligibilityMode,
        excludePreviousWinners: updated.excludePreviousWinners,
        animationDurationMs: updated.animationDurationMs,
        countdownMs: updated.countdownMs,
      }),
    });

    return NextResponse.json({
      settings: {
        eligibilityMode: updated.eligibilityMode,
        excludePreviousWinners: updated.excludePreviousWinners,
        animationDurationMs: updated.animationDurationMs,
        countdownMs: updated.countdownMs,
        updatedAt: updated.updatedAt.toISOString(),
      },
    });
  } catch (err) {
    console.error("raffle settings patch failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

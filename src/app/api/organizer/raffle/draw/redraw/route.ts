import { NextResponse } from "next/server";
import { z } from "zod";
import { requireValidStaffSession } from "@/lib/staff-session";
import { deriveVisualPhase, voidAndRedraw } from "@/lib/raffle";
import { rejectIfArchiveReadOnly } from "@/lib/event-archive";

const bodySchema = z.object({
  drawId: z.string().min(1),
  reason: z.string().trim().min(3).max(500),
  idempotencyKey: z.string().trim().min(8).max(80),
});

export async function POST(request: Request) {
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
      return NextResponse.json(
        { error: "drawId, reason, and idempotencyKey required." },
        { status: 400 },
      );
    }

    const result = await voidAndRedraw({
      drawId: parsed.data.drawId,
      reason: parsed.data.reason,
      idempotencyKey: parsed.data.idempotencyKey,
      actorId: session.staffId,
      actorLabel: session.username,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    const now = new Date();
    const phase = deriveVisualPhase(result.draw, now);
    return NextResponse.json({
      voidedId: result.voidedId,
      replay: result.replay,
      draw: {
        id: result.draw.id,
        status: result.draw.status,
        phase,
        prizeId: result.draw.prizeId,
        prizeName: result.draw.prize.name,
        organizerWinnerDisplayName: result.draw.winnerDisplayName,
        winnerDisplayName:
          phase === "reveal" || phase === "confirmed"
            ? result.draw.winnerDisplayName
            : null,
        eligibleCount: result.draw.eligibleCount,
        startedAt: result.draw.startedAt.toISOString(),
        countdownEndsAt: result.draw.countdownEndsAt.toISOString(),
        shuffleEndsAt: result.draw.shuffleEndsAt.toISOString(),
        revealAt: result.draw.revealAt.toISOString(),
        serverNow: now.toISOString(),
      },
    });
  } catch (err) {
    console.error("raffle redraw failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

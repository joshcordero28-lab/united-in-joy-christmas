import { NextResponse } from "next/server";
import { z } from "zod";
import { requireValidStaffSession } from "@/lib/staff-session";
import { confirmDraw } from "@/lib/raffle";
import { rejectIfArchiveReadOnly } from "@/lib/event-archive";

const bodySchema = z.object({
  drawId: z.string().min(1),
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
      return NextResponse.json({ error: "drawId required." }, { status: 400 });
    }

    const result = await confirmDraw({
      drawId: parsed.data.drawId,
      actorId: session.staffId,
      actorLabel: session.username,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({
      replay: result.replay,
      draw: {
        id: result.draw.id,
        status: result.draw.status,
        winnerDisplayName: result.draw.winnerDisplayName,
        confirmedAt: result.draw.confirmedAt?.toISOString() ?? null,
      },
    });
  } catch (err) {
    console.error("raffle draw confirm failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

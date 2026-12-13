import { NextResponse } from "next/server";
import { z } from "zod";
import { requireValidStaffSession } from "@/lib/staff-session";
import { resetRaffle } from "@/lib/raffle";
import { rejectIfArchiveReadOnly } from "@/lib/event-archive";

const bodySchema = z.object({
  confirmation: z.string(),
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
      return NextResponse.json({ error: "confirmation required." }, { status: 400 });
    }

    const result = await resetRaffle({
      confirmation: parsed.data.confirmation,
      actorId: session.staffId,
      actorLabel: session.username,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("raffle reset failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

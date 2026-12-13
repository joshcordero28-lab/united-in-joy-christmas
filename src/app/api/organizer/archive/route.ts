import { NextResponse } from "next/server";
import { z } from "zod";
import { requireValidStaffSession } from "@/lib/staff-session";
import { writeAudit } from "@/lib/audit";
import {
  ARCHIVE_CONFIRM_OFF,
  ARCHIVE_CONFIRM_ON,
  isEventArchived,
  setArchiveMode,
} from "@/lib/event-archive";

const schema = z.object({
  archiveMode: z.boolean(),
  confirmPhrase: z.string().trim().min(1).max(40),
});

export async function GET() {
  try {
    try {
      await requireValidStaffSession(["ORGANIZER"]);
    } catch {
      return NextResponse.json({ error: "Organizer only." }, { status: 403 });
    }
    return NextResponse.json(
      { archiveMode: await isEventArchived() },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (err) {
    console.error("archive get failed", err);
    return NextResponse.json({ error: "Failed to load archive mode." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    let session;
    try {
      session = await requireValidStaffSession(["ORGANIZER"]);
    } catch {
      return NextResponse.json({ error: "Organizer only." }, { status: 403 });
    }

    const body = await request.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid archive request." }, { status: 400 });
    }

    const expected = parsed.data.archiveMode ? ARCHIVE_CONFIRM_ON : ARCHIVE_CONFIRM_OFF;
    if (parsed.data.confirmPhrase !== expected) {
      return NextResponse.json(
        { error: `Type ${expected} to confirm.` },
        { status: 400 },
      );
    }

    const event = await setArchiveMode(parsed.data.archiveMode);
    await writeAudit({
      actorId: session.staffId,
      actorLabel: session.username,
      action: parsed.data.archiveMode ? "event.archive_on" : "event.archive_off",
      entityType: "EventConfig",
      entityId: "default",
      detail: parsed.data.archiveMode
        ? "Public participation closed. Records read-only."
        : "Event reactivated by organizer confirmation.",
    });

    return NextResponse.json(
      { archiveMode: event.archiveMode },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (err) {
    console.error("archive update failed", err);
    return NextResponse.json({ error: "Archive update failed." }, { status: 500 });
  }
}

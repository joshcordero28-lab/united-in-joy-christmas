import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export const ARCHIVE_CONFIRM_ON = "ARCHIVE EVENT";
export const ARCHIVE_CONFIRM_OFF = "REOPEN EVENT";

const NO_STORE = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

let cached: { archived: boolean; at: number } | null = null;
const CACHE_MS = 750;

export function invalidateArchiveCache() {
  cached = null;
}

/** Server-side archive flag. Survives restarts because it is stored on EventConfig. */
export async function isEventArchived(): Promise<boolean> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.archived;
  const event = await prisma.eventConfig.findUnique({
    where: { id: "default" },
    select: { archiveMode: true },
  });
  // A missing settings row is treated as closed so a partial deploy cannot reopen the event.
  const archived = event ? event.archiveMode : true;
  cached = { archived, at: Date.now() };
  return archived;
}

export function eventClosedJson(status = 403) {
  return NextResponse.json(
    { error: "The event website is now closed." },
    { status, headers: NO_STORE },
  );
}

export function archiveReadOnlyJson() {
  return NextResponse.json(
    { error: "Event records are read-only while the archive is on." },
    { status: 403, headers: NO_STORE },
  );
}

/** Public participation and public record APIs. Returns a response when closed. */
export async function rejectIfPublicClosed(): Promise<NextResponse | null> {
  if (await isEventArchived()) return eventClosedJson(403);
  return null;
}

/** Historical mutations stay blocked while archive mode is on. */
export async function rejectIfArchiveReadOnly(): Promise<NextResponse | null> {
  if (await isEventArchived()) return archiveReadOnlyJson();
  return null;
}

export async function setArchiveMode(archiveMode: boolean) {
  const event = await prisma.eventConfig.update({
    where: { id: "default" },
    data: { archiveMode },
  });
  invalidateArchiveCache();
  return event;
}

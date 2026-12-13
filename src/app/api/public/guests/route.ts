import { NextResponse } from "next/server";
import { getCapacitySnapshot } from "@/lib/capacity";
import { publicGuestDisplay } from "@/lib/guest-display";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { PUBLIC_GUESTS_PER_MIN, RATE_WINDOW_MS } from "@/lib/event-limits";
import { rejectIfPublicClosed } from "@/lib/event-archive";

/**
 * Public guest occupancy — count + capacity only (no names / PII).
 * Short Cache-Control + in-memory TTL keep homepage polling light on the DB.
 */
export async function GET(request: Request) {
    const archiveBlock = await rejectIfPublicClosed();
    if (archiveBlock) return archiveBlock;
  try {
    const limited = await rateLimit(
      `public-guests:${clientIp(request)}`,
      PUBLIC_GUESTS_PER_MIN,
      RATE_WINDOW_MS,
    );
    if (!limited.ok) {
      return NextResponse.json(
        { error: "Too many requests." },
        { status: 429, headers: { "Retry-After": String(limited.retryAfterSeconds) } },
      );
    }
    const snapshot = publicGuestDisplay(await getCapacitySnapshot());
    return NextResponse.json(
      {
        count: snapshot.count,
        capacity: snapshot.capacity,
        remaining: snapshot.remaining,
        full: snapshot.full,
      },
      {
        headers: {
          "Cache-Control": "private, no-store, max-age=0",
        },
      },
    );
  } catch (err) {
    console.error("public guests failed", err);
    return NextResponse.json({ error: "Unable to load guest count." }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import {
  buildPublicSnapshot,
  ensureLivePollClosedIfExpiredByPublicId,
} from "@/lib/live-voting";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { LIVE_RESULTS_PER_MIN, RATE_WINDOW_MS } from "@/lib/event-limits";
import { rejectIfPublicClosed } from "@/lib/event-archive";

type Params = { params: Promise<{ slug: string }> };

/**
 * Public poll snapshot for guest + projector pages.
 * Aggregate counts only — never guest codes or individual ballots.
 * Clients poll this endpoint; remaining time is derived from server timestamps.
 */
export async function GET(request: Request, { params }: Params) {
    const archiveBlock = await rejectIfPublicClosed();
    if (archiveBlock) return archiveBlock;
  try {
    // Sized for 300 guest pages polling every 1500ms, plus the projector.
    const limited = await rateLimit(
      `live-results:${clientIp(request)}`,
      LIVE_RESULTS_PER_MIN,
      RATE_WINDOW_MS,
    );
    if (!limited.ok) {
      return NextResponse.json(
        { error: "Too many requests." },
        {
          status: 429,
          headers: { "Retry-After": String(limited.retryAfterSeconds) },
        },
      );
    }

    const { slug } = await params;
    const poll = await ensureLivePollClosedIfExpiredByPublicId(slug);
    if (!poll) {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }

    const snapshot = await buildPublicSnapshot(poll);
    return NextResponse.json(snapshot, {
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("live-voting public get failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

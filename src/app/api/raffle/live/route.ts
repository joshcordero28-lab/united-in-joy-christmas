import { NextResponse } from "next/server";
import { buildPublicSnapshot } from "@/lib/raffle";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { rafflePublicLimit } from "@/lib/event-limits";

/**
 * Public raffle snapshot for projector + guest phones.
 * Short-poll friendly; never exposes guest codes, contact info, or internal ids.
 */
export async function GET(request: Request) {
  try {
    const ip = clientIp(request);
    // Default covers 300 viewers on one IP at the 800ms active poll, plus 50%
    // headroom. RAFFLE_PUBLIC_RATE_LIMIT can still raise or lower the budget.
    const limited = await rateLimit(`raffle-public:${ip}`, rafflePublicLimit(), 60_000);
    if (!limited.ok) {
      return NextResponse.json(
        { error: "Too many requests." },
        {
          status: 429,
          headers: { "Retry-After": String(limited.retryAfterSeconds) },
        },
      );
    }

    const snapshot = await buildPublicSnapshot();
    return NextResponse.json(snapshot, {
      headers: {
        // Short private cache so many viewers share work within a second;
        // clients still poll frequently for draw sync.
        "Cache-Control": "private, max-age=1",
      },
    });
  } catch (err) {
    console.error("raffle public get failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

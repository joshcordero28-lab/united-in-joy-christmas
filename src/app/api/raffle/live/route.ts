import { NextResponse } from "next/server";
import { buildPublicSnapshot } from "@/lib/raffle";
import { clientIp, rateLimit } from "@/lib/rate-limit";

/**
 * Public raffle snapshot for projector + guest phones.
 * Short-poll friendly; never exposes guest codes, contact info, or internal ids.
 */
export async function GET(request: Request) {
  try {
    const ip = clientIp(request);
    // Per-IP budget sized for short-poll (~1–2s). Distinct viewers have distinct IPs
    // in production; same-IP load tests may raise RAFFLE_PUBLIC_RATE_LIMIT.
    const limit = Number(process.env.RAFFLE_PUBLIC_RATE_LIMIT || 180);
    const limited = await rateLimit(
      `raffle-public:${ip}`,
      Number.isFinite(limit) && limit > 0 ? limit : 180,
      60_000,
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

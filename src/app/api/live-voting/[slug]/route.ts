import { NextResponse } from "next/server";
import {
  buildPublicSnapshot,
  ensureLivePollClosedIfExpiredByPublicId,
} from "@/lib/live-voting";

type Params = { params: Promise<{ slug: string }> };

/**
 * Public poll snapshot for guest + projector pages.
 * Aggregate counts only — never guest codes or individual ballots.
 * Clients poll this endpoint; remaining time is derived from server timestamps.
 */
export async function GET(_request: Request, { params }: Params) {
  try {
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

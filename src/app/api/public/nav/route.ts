import { NextResponse } from "next/server";
import { getPublicVotingGate } from "@/lib/voting-public";

/**
 * Minimal public nav flags. When Audience Choice is feature-disabled or not
 * revealed, audienceChoice is omitted entirely (not sent as false) so the
 * feature is not advertised.
 */
export async function GET() {
  try {
    const gate = await getPublicVotingGate();
    if (gate.featureEnabled && gate.visible) {
      return NextResponse.json({ audienceChoice: true });
    }
    return NextResponse.json({});
  } catch {
    return NextResponse.json({});
  }
}

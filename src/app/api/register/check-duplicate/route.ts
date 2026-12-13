import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { RATE_WINDOW_MS, REGISTER_DUP_PER_MIN } from "@/lib/event-limits";
import { rejectIfPublicClosed } from "@/lib/event-archive";

const schema = z.object({
  managerName: z.string().trim().min(2).max(80).optional(),
  fullName: z.string().trim().min(2).max(80).optional(),
  phone: z.string().trim().max(40).optional().or(z.literal("")),
  email: z.string().trim().email().optional().or(z.literal("")),
  attendees: z
    .array(z.object({ fullName: z.string().trim().min(2).max(80) }))
    .max(8)
    .optional(),
});

/**
 * Registration UI still calls this before submit.
 * Do not confirm whether an email, phone, or name is already registered —
 * that check happens only on the actual registration POST.
 */
export async function POST(request: Request) {
    const archiveBlock = await rejectIfPublicClosed();
    if (archiveBlock) return archiveBlock;
  try {
    const ip = clientIp(request);
    const limited = await rateLimit(
      `register-dup:${ip}`,
      REGISTER_DUP_PER_MIN,
      RATE_WINDOW_MS,
    );
    if (!limited.ok) {
      return NextResponse.json({ error: "Too many attempts." }, { status: 429 });
    }

    const body = await request.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid details." }, { status: 400 });
    }

    return NextResponse.json({
      possibleDuplicate: false,
      message: null,
    });
  } catch (err) {
    console.error("duplicate check failed", err);
    return NextResponse.json({ error: "Could not check registration." }, { status: 500 });
  }
}

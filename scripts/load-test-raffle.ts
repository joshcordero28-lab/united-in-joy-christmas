/**
 * Load test: ~150 guests in DB + 150 concurrent public raffle viewers.
 * Usage: BASE_URL=http://127.0.0.1:3000 npx tsx scripts/load-test-raffle.ts
 *
 * Reports latency percentiles and error rates. Uses test DB only.
 */
import { PrismaClient, TicketStatus } from "@prisma/client";
import { randomInt } from "crypto";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";
const VIEWERS = Number(process.env.RAFFLE_LOAD_VIEWERS || 150);
const ROUNDS = Number(process.env.RAFFLE_LOAD_ROUNDS || 8);
const GUEST_TARGET = Number(process.env.RAFFLE_LOAD_GUESTS || 150);

const prisma = new PrismaClient();

function pct(sorted: number[], p: number) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx]!;
}

async function ensureGuests() {
  const issued = await prisma.attendee.count({
    where: { status: TicketStatus.ISSUED },
  });
  if (issued >= GUEST_TARGET) {
    // Ensure many are checked in for raffle eligibility.
    await prisma.attendee.updateMany({
      where: { status: TicketStatus.ISSUED, checkedInAt: null },
      data: { checkedInAt: new Date(), checkInMethod: "load-test" },
    });
    return issued;
  }

  const need = GUEST_TARGET - issued;
  console.log(`Seeding ${need} test guests for load test…`);
  for (let i = 0; i < need; i++) {
    const token = `load_${Date.now()}_${i}_${randomInt(1e9)}`;
    const party = await prisma.registrationParty.create({
      data: {
        managerName: `Load Guest ${issued + i}`,
        managerToken: `mgr_${token}`,
        bookingRef: `LOAD${String(issued + i).padStart(5, "0")}`,
      },
    });
    await prisma.attendee.create({
      data: {
        fullName: `Load Guest ${issued + i}`,
        ticketToken: token,
        ticketNumber: `UIJ2026-L${String(issued + i).padStart(5, "0")}-01`,
        votingCredentialHash: `hash_${token}`,
        status: TicketStatus.ISSUED,
        issuedAt: new Date(),
        checkedInAt: new Date(),
        checkInMethod: "load-test",
        registrationPartyId: party.id,
      },
    });
  }
  return GUEST_TARGET;
}

async function clearPublicLimits() {
  await prisma.rateLimitBucket.deleteMany({
    where: { id: { startsWith: "raffle-public:" } },
  });
}

async function main() {
  // Local single-IP fan-out is not production traffic (each phone has its own IP).
  // Raise the per-IP budget for this process so we can still stress the handler.
  if (!process.env.RAFFLE_PUBLIC_RATE_LIMIT) {
    process.env.RAFFLE_PUBLIC_RATE_LIMIT = String(VIEWERS * ROUNDS * 2);
  }

  await prisma.eventConfig.update({
    where: { id: "default" },
    data: { capacity: Math.max(GUEST_TARGET + 50, 200) },
  });

  const guests = await ensureGuests();
  console.log(`Guests in DB (issued): ${guests}`);
  console.log(`Viewers=${VIEWERS} rounds=${ROUNDS} endpoint=/api/raffle/live`);
  console.log(
    `Note: production rate-limits per client IP; this run clears buckets between rounds to simulate many IPs from one host.`,
  );

  const latencies: number[] = [];
  let errors = 0;
  let ok = 0;
  let rateLimited = 0;

  for (let round = 0; round < ROUNDS; round++) {
    await clearPublicLimits();
    const batch = Array.from({ length: VIEWERS }, async () => {
      const t0 = performance.now();
      try {
        const res = await fetch(`${BASE}/api/raffle/live`, { cache: "no-store" });
        const ms = performance.now() - t0;
        latencies.push(ms);
        if (!res.ok) {
          if (res.status === 429) rateLimited += 1;
          errors += 1;
          return;
        }
        ok += 1;
      } catch {
        latencies.push(performance.now() - t0);
        errors += 1;
      }
    });
    await Promise.all(batch);
    process.stdout.write(`.`);
  }
  console.log("");

  latencies.sort((a, b) => a - b);
  const total = ok + errors;
  const report = {
    guests,
    viewersPerRound: VIEWERS,
    rounds: ROUNDS,
    totalRequests: total,
    ok,
    errors,
    rateLimited,
    errorRate: total ? errors / total : 0,
    latencyMs: {
      p50: Math.round(pct(latencies, 50)),
      p95: Math.round(pct(latencies, 95)),
      p99: Math.round(pct(latencies, 99)),
      max: Math.round(latencies[latencies.length - 1] || 0),
    },
    dbNote:
      "Handler uses a single snapshot query path; Postgres local VM — see latencyMs for end-to-end cost.",
  };

  console.log(JSON.stringify(report, null, 2));

  // Soft thresholds for local VM
  if (report.errorRate > 0.05) {
    console.error("FAIL: error rate > 5%");
    process.exit(1);
  }
  if (report.latencyMs.p95 > 5000) {
    console.error("FAIL: p95 latency > 5s");
    process.exit(1);
  }
  console.log("Load test passed soft thresholds (errorRate≤5%, p95≤5s).");
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});

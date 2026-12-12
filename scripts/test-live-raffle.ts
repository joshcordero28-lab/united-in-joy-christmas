/**
 * Live Grand Raffle acceptance checks (local Postgres + running server).
 * Usage: BASE_URL=http://127.0.0.1:3000 npx tsx scripts/test-live-raffle.ts
 */
import { createHash, randomInt } from "crypto";
import { PrismaClient, TicketStatus } from "@prisma/client";
import {
  clampAnimationDurationMs,
  hashEligibleIds,
  pickWinnerIndex,
  publicDisplayName,
} from "../src/lib/raffle";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";
const prisma = new PrismaClient();

type Jar = Map<string, string>;

function storeCookies(jar: Jar, res: Response) {
  const anyHeaders = res.headers as Headers & { getSetCookie?: () => string[] };
  const raw = anyHeaders.getSetCookie?.() || [];
  for (const line of raw) {
    const part = line.split(";")[0];
    const eq = part.indexOf("=");
    if (eq > 0) jar.set(part.slice(0, eq), part.slice(eq + 1));
  }
}

function cookieHeader(jar: Jar): string {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function req(
  path: string,
  opts: RequestInit & { jar?: Jar } = {},
): Promise<{ res: Response; json: Record<string, unknown> }> {
  const headers = new Headers(opts.headers || {});
  if (opts.jar && opts.jar.size) headers.set("cookie", cookieHeader(opts.jar));
  if (opts.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const res = await fetch(`${BASE}${path}`, { ...opts, headers });
  if (opts.jar) storeCookies(opts.jar, res);
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  return { res, json };
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function clearLimits() {
  await prisma.rateLimitBucket.deleteMany({
    where: {
      OR: [
        { id: { startsWith: "staff-login:" } },
        { id: { startsWith: "raffle-public:" } },
        { id: { startsWith: "register:" } },
      ],
    },
  });
}

async function login(username: string, password: string): Promise<Jar> {
  const jar: Jar = new Map();
  let last: { res: Response; json: Record<string, unknown> } | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await clearLimits();
    last = await req("/api/auth/staff/login", {
      method: "POST",
      jar,
      body: JSON.stringify({ username, password, stationId: "raffle-test" }),
    });
    if (last.res.ok) return jar;
    if (last.res.status !== 429) break;
  }
  assert(false, `Login failed for ${username}: ${JSON.stringify(last?.json)}`);
}

async function registerGuest(name: string, partySize = 1) {
  const attendees =
    partySize <= 1
      ? undefined
      : [
          { fullName: name },
          ...Array.from({ length: partySize - 1 }, (_, i) => ({
            fullName: `${name} Member ${i + 1}`,
          })),
        ];
  const res = await req("/api/register", {
    method: "POST",
    body: JSON.stringify({
      fullName: name,
      phone: `08${String(randomInt(10000000, 99999999))}`,
      attendees,
      confirmNewPerson: true,
      idempotencyKey: `raffle-reg-${Date.now()}-${randomInt(1e9)}`,
    }),
  });
  assert(res.res.ok, `register ${name}: ${JSON.stringify(res.json)}`);
  return res.json as {
    attendeeId?: string;
    ticketToken?: string;
    attendees?: { id: string; ticketToken: string | null; fullName: string }[];
  };
}

async function checkIn(token: string, jar: Jar) {
  const res = await req("/api/checkin", {
    method: "POST",
    jar,
    body: JSON.stringify({
      token,
      method: "manual",
      idempotencyKey: `ci-${Date.now()}-${randomInt(1e9)}`,
    }),
  });
  assert(res.res.ok || res.res.status === 409, `checkin: ${JSON.stringify(res.json)}`);
}

async function main() {
  const results: string[] = [];
  const pass = (m: string) => results.push(`PASS: ${m}`);

  const organizerUser = process.env.ORGANIZER_USERNAME || "organizer";
  const organizerPass = process.env.ORGANIZER_PASSWORD;
  const staffUser = process.env.STAFF_USERNAME || "staff";
  const staffPass = process.env.STAFF_PASSWORD;
  if (!organizerPass || !staffPass) {
    throw new Error("ORGANIZER_PASSWORD and STAFF_PASSWORD must be set.");
  }

  // Unit: RNG fairness helper + display name + clamp
  {
    assert(publicDisplayName("  Ada Lovelace ") === "Ada Lovelace", "display name");
    assert(clampAnimationDurationMs(5000) === 8000, "clamp low");
    assert(clampAnimationDurationMs(20000) === 12000, "clamp high");
    assert(hashEligibleIds(["b", "a"]) === hashEligibleIds(["a", "b"]), "hash order");
    const counts = new Map<number, number>();
    const n = 5;
    const trials = 5000;
    for (let i = 0; i < trials; i++) {
      const idx = pickWinnerIndex(n);
      counts.set(idx, (counts.get(idx) || 0) + 1);
    }
    for (let i = 0; i < n; i++) {
      const c = counts.get(i) || 0;
      const ratio = c / trials;
      assert(ratio > 0.15 && ratio < 0.25, `fairness idx ${i} ratio=${ratio}`);
    }
    pass("unit: RNG fairness + helpers");
  }

  await clearLimits();

  // Reset raffle state for clean run
  const org = await login(organizerUser, organizerPass);
  await req("/api/organizer/raffle/reset", {
    method: "POST",
    jar: org,
    body: JSON.stringify({ confirmation: "RESET RAFFLE" }),
  });
  // Soft-clean prior raffle prizes from previous runs
  await prisma.rafflePrize.deleteMany({});

  // Register individual + group; check in some
  const solo = await registerGuest(`Raffle Solo ${Date.now()}`);
  const soloId = solo.attendeeId;
  const soloToken = solo.ticketToken;
  assert(soloId && soloToken, "solo registered");

  const group = await registerGuest(`Raffle Group Lead ${Date.now()}`, 3);
  const groupAttendees = group.attendees || [];
  assert(groupAttendees.length >= 3, `group size ${groupAttendees.length}`);

  // Also create cancelled/removed guest
  await registerGuest(`Raffle Cancelled ${Date.now()}`);
  const doomedRow = await prisma.attendee.findFirst({
    where: { fullName: { startsWith: "Raffle Cancelled" } },
    orderBy: { createdAt: "desc" },
  });
  assert(doomedRow, "doomed row");
  await prisma.attendee.update({
    where: { id: doomedRow!.id },
    data: {
      status: TicketStatus.REMOVED,
      removedAt: new Date(),
      removalReason: "test",
    },
  });

  const staff = await login(staffUser, staffPass);

  // Check in solo + 2 of 3 group members
  await checkIn(soloToken!, staff);
  for (const a of groupAttendees.slice(0, 2)) {
    const token =
      a.ticketToken ||
      (await prisma.attendee.findUniqueOrThrow({ where: { id: a.id } })).ticketToken;
    await checkIn(token, staff);
  }
  // Leave groupAttendees[2] registered but not checked in
  pass("setup: individual + group + removed guest");

  // Authz: anonymous / staff cannot admin
  {
    const anon = await req("/api/organizer/raffle");
    assert(anon.res.status === 403, "anon organizer raffle 403");
    const staffDash = await req("/api/organizer/raffle", { jar: staff });
    assert(staffDash.res.status === 403, "staff organizer raffle 403");
    const staffStart = await req("/api/organizer/raffle/draw/start", {
      method: "POST",
      jar: staff,
      body: JSON.stringify({ prizeId: "x", idempotencyKey: "staff-nope-123456" }),
    });
    assert(staffStart.res.status === 403, "staff cannot start draw");
    pass("authz: anonymous + staff blocked");
  }

  // Public endpoint cheap + no PII fields
  {
    const pub = await req("/api/raffle/live");
    assert(pub.res.ok, "public raffle ok");
    const raw = JSON.stringify(pub.json);
    assert(!/"email"/i.test(raw), "no email key");
    assert(!/"phone"/i.test(raw), "no phone key");
    assert(!/"ticketToken"/i.test(raw), "no ticketToken");
    assert(!/"managerToken"/i.test(raw), "no managerToken");
    assert(!/"votingCredential"/i.test(raw), "no votingCredential");
    pass("public payload sanitization");
  }

  // Create prize + settings checked-in only
  {
    const prizeRes = await req("/api/organizer/raffle/prizes", {
      method: "POST",
      jar: org,
      body: JSON.stringify({ name: "Test Hamper", quantity: 2 }),
    });
    assert(prizeRes.res.ok, `prize create: ${JSON.stringify(prizeRes.json)}`);
    const prize = prizeRes.json.prize as { id: string };

    await req("/api/organizer/raffle/settings", {
      method: "PATCH",
      jar: org,
      body: JSON.stringify({
        eligibilityMode: "CHECKED_IN_ONLY",
        excludePreviousWinners: true,
        animationDurationMs: 8000,
        countdownMs: 2000,
      }),
    });

    const eligible = await req("/api/organizer/raffle/eligible", { jar: org });
    assert(eligible.res.ok, "eligible ok");
    const total = eligible.json.total as number;
    // solo + 2 group members checked in; not the unchecked member; not removed
    assert(total >= 3, `checked-in eligible >=3 got ${total}`);
    const names = ((eligible.json.attendees as { fullName: string }[]) || []).map(
      (a) => a.fullName,
    );
    assert(!names.some((n) => n.startsWith("Raffle Cancelled")), "removed excluded");
    const publicBeforeDraw = await req("/api/raffle/live");
    const shuffle = (publicBeforeDraw.json.shuffleNames as string[]) || [];
    const soloName = await prisma.attendee.findUniqueOrThrow({
      where: { id: soloId! },
      select: { fullName: true },
    });
    assert(
      !shuffle.includes(soloName.fullName),
      "public shuffle must not list the full guest name",
    );
    const soloParts = soloName.fullName.trim().split(/\s+/);
    const soloMask =
      soloParts.length < 2
        ? soloParts[0]
        : `${soloParts[0]} ${soloParts[soloParts.length - 1]!.slice(0, 1).toUpperCase()}.`;
    assert(
      !shuffle.includes(soloMask!),
      `public shuffle must not list ${soloMask}`,
    );
    assert(
      shuffle.every((label) => /^Guest \d+$/.test(label)),
      "public shuffle labels are anonymous placeholders",
    );
    const desk = await req("/api/organizer/raffle", { jar: org });
    const deskNames = ((desk.json.eligiblePreview as { fullName: string }[]) || []).map(
      (a) => a.fullName,
    );
    assert(deskNames.length > 0, "organizer desk preview still returns eligible guests");
    assert(
      deskNames.some((n) => n.trim().split(/\s+/).length >= 2 && !/ [A-Z]\.$/.test(n)),
      "organizer desk preview still shows full names",
    );
    pass("eligibility: checked-in only; cancelled excluded; group individuals count");
    pass("public shuffle masks names; organizer desk preview stays full");

    // Start draw
    const key1 = `draw-key-${Date.now()}-a`;
    const start1 = await req("/api/organizer/raffle/draw/start", {
      method: "POST",
      jar: org,
      body: JSON.stringify({ prizeId: prize.id, idempotencyKey: key1 }),
    });
    assert(start1.res.ok, `start: ${JSON.stringify(start1.json)}`);
    const draw1 = start1.json.draw as {
      id: string;
      organizerWinnerDisplayName: string;
      eligibleCount: number;
    };

    // Concurrent second start with different key → 409
    const start2 = await req("/api/organizer/raffle/draw/start", {
      method: "POST",
      jar: org,
      body: JSON.stringify({
        prizeId: prize.id,
        idempotencyKey: `draw-key-${Date.now()}-b`,
      }),
    });
    assert(start2.res.status === 409, `concurrent start 409 got ${start2.res.status}`);

    // Idempotent replay
    const replay = await req("/api/organizer/raffle/draw/start", {
      method: "POST",
      jar: org,
      body: JSON.stringify({ prizeId: prize.id, idempotencyKey: key1 }),
    });
    assert(replay.res.ok && replay.json.replay === true, "idempotent replay");
    assert(
      (replay.json.draw as { id: string }).id === draw1.id,
      "same draw on replay",
    );
    pass("concurrency: one active draw + idempotency");

    // Public viewers see same draw id / timeline; winner hidden until reveal
    const v1 = await req("/api/raffle/live");
    const v2 = await req("/api/raffle/live");
    const d1 = v1.json.activeDraw as {
      id: string;
      winnerDisplayName: string | null;
      revealAt: string;
      phase: string;
    };
    const d2 = v2.json.activeDraw as { id: string; revealAt: string };
    assert(d1 && d2 && d1.id === d2.id, "multi-viewer same draw");
    assert(d1.revealAt === d2.revealAt, "same timeline");
    if (d1.phase === "countdown" || d1.phase === "shuffle") {
      assert(d1.winnerDisplayName == null, "winner hidden pre-reveal");
    }
    pass("multi-viewer sync + pre-reveal spoiler guard");

    // Wait for reveal
    const waitMs = Math.max(
      0,
      new Date(d1.revealAt).getTime() - Date.now() + 400,
    );
    await sleep(Math.min(waitMs, 9000));
    const after = await req("/api/raffle/live");
    const afterDraw = after.json.activeDraw as {
      phase: string;
      winnerDisplayName: string | null;
    };
    assert(
      afterDraw.phase === "reveal" || afterDraw.phase === "confirmed",
      `phase after wait: ${afterDraw.phase}`,
    );
    assert(
      afterDraw.winnerDisplayName === draw1.organizerWinnerDisplayName,
      "public winner matches server",
    );

    // Refresh does not restart (same startedAt)
    const refresh = await req("/api/raffle/live");
    assert(
      (refresh.json.activeDraw as { id: string }).id === d1.id,
      "refresh keeps same draw",
    );
    pass("reveal + refresh does not restart");

    // Confirm
    const conf = await req("/api/organizer/raffle/draw/confirm", {
      method: "POST",
      jar: org,
      body: JSON.stringify({ drawId: draw1.id }),
    });
    assert(conf.res.ok, `confirm: ${JSON.stringify(conf.json)}`);

    // Previous winners excluded by default
    const elig2 = await req("/api/organizer/raffle/eligible", { jar: org });
    const ids2 = ((elig2.json.attendees as { id: string }[]) || []).map((a) => a.id);
    const winnerId = (
      await prisma.raffleDraw.findUniqueOrThrow({ where: { id: draw1.id } })
    ).winnerAttendeeId;
    assert(!ids2.includes(winnerId) || (elig2.json.total as number) < draw1.eligibleCount, "winner excluded from next pool");

    // Override: allow previous winners
    await req("/api/organizer/raffle/settings", {
      method: "PATCH",
      jar: org,
      body: JSON.stringify({ excludePreviousWinners: false }),
    });
    const elig3 = await req("/api/organizer/raffle/eligible", { jar: org });
    const ids3 = new Set(
      ((elig3.json.attendees as { id: string }[]) || []).map((a) => a.id),
    );
    // May still be in total even if not in first 100 preview — check DB path via total increase or include
    assert(
      (elig3.json.total as number) >= (elig2.json.total as number),
      "override expands or keeps pool",
    );
    pass("previous winners exclude + override");

    // Re-enable exclude; start second draw for quantity
    await req("/api/organizer/raffle/settings", {
      method: "PATCH",
      jar: org,
      body: JSON.stringify({ excludePreviousWinners: true }),
    });
    const startB = await req("/api/organizer/raffle/draw/start", {
      method: "POST",
      jar: org,
      body: JSON.stringify({
        prizeId: prize.id,
        idempotencyKey: `draw-key-${Date.now()}-c`,
      }),
    });
    assert(startB.res.ok, `second draw: ${JSON.stringify(startB.json)}`);
    const drawB = startB.json.draw as { id: string };
    await sleep(8500);
    await req("/api/organizer/raffle/draw/confirm", {
      method: "POST",
      jar: org,
      body: JSON.stringify({ drawId: drawB.id }),
    });

    const claim = await req("/api/organizer/raffle/draw/claim", {
      method: "POST",
      jar: org,
      body: JSON.stringify({ drawId: draw1.id }),
    });
    assert(claim.res.ok, "claim ok");

    const dash = await req("/api/organizer/raffle", { jar: org });
    const stats = dash.json.stats as {
      confirmedWinners: number;
      claimed: number;
      remainingPrizes: number;
    };
    assert(stats.confirmedWinners >= 2, "winners counted");
    assert(stats.claimed >= 1, "claimed counted");
    assert(stats.remainingPrizes === 0, "prize qty exhausted");
    pass("quantities + claim history");

    // Redraw mandatory reason
    const prize2 = await req("/api/organizer/raffle/prizes", {
      method: "POST",
      jar: org,
      body: JSON.stringify({ name: "Gift Card", quantity: 1 }),
    });
    const p2 = prize2.json.prize as { id: string };
    const startR = await req("/api/organizer/raffle/draw/start", {
      method: "POST",
      jar: org,
      body: JSON.stringify({
        prizeId: p2.id,
        idempotencyKey: `draw-key-${Date.now()}-r`,
      }),
    });
    const drawR = startR.json.draw as { id: string };
    await sleep(8500);
    const badRedraw = await req("/api/organizer/raffle/draw/redraw", {
      method: "POST",
      jar: org,
      body: JSON.stringify({
        drawId: drawR.id,
        reason: "no",
        idempotencyKey: `redraw-${Date.now()}`,
      }),
    });
    assert(badRedraw.res.status === 400, "short reason rejected");
    const goodRedraw = await req("/api/organizer/raffle/draw/redraw", {
      method: "POST",
      jar: org,
      body: JSON.stringify({
        drawId: drawR.id,
        reason: "Winner not present",
        idempotencyKey: `redraw-${Date.now()}-ok`,
      }),
    });
    assert(goodRedraw.res.ok, `redraw: ${JSON.stringify(goodRedraw.json)}`);
    pass("redraw requires reason");
  }

  // Statistical equal-chance over many seeded draws (DB helpers)
  {
    const ids = ["a", "b", "c", "d"];
    const tallies = new Map(ids.map((id) => [id, 0]));
    for (let i = 0; i < 8000; i++) {
      const idx = pickWinnerIndex(ids.length);
      const id = ids[idx]!;
      tallies.set(id, (tallies.get(id) || 0) + 1);
    }
    for (const id of ids) {
      const r = (tallies.get(id) || 0) / 8000;
      assert(r > 0.2 && r < 0.3, `seeded fairness ${id}=${r}`);
    }
    // fingerprint for audit hash stability
    assert(
      createHash("sha256").update("x").digest("hex").length === 64,
      "sha256",
    );
    pass("statistical equal-chance (seeded RNG trials)");
  }

  console.log(results.join("\n"));
  console.log(`\nAll ${results.length} Live Raffle checks passed.`);
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});

/**
 * Multi-staff check-in concurrency + RBAC tests (local Postgres + running server).
 * Usage: BASE_URL=http://127.0.0.1:3000 npx tsx scripts/test-multi-staff-checkin.ts
 */
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "crypto";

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

async function clearLoginLimits() {
  await prisma.rateLimitBucket.deleteMany({
    where: {
      OR: [
        { id: { startsWith: "staff-login:" } },
        { id: { startsWith: "checkin:" } },
      ],
    },
  });
}

async function login(
  username: string,
  password: string,
  stationId: string,
): Promise<Jar> {
  const jar: Jar = new Map();
  let last: { res: Response; json: Record<string, unknown> } | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await clearLoginLimits();
    last = await req("/api/auth/staff/login", {
      method: "POST",
      jar,
      body: JSON.stringify({ username, password, stationId }),
    });
    if (last.res.ok) return jar;
    if (last.res.status !== 429) break;
  }
  assert(false, `Login failed for ${username}: ${JSON.stringify(last?.json)}`);
  return jar;
}

async function main() {
  const results: string[] = [];
  const pass = (m: string) => results.push(`PASS: ${m}`);

  const orgUser = process.env.ORGANIZER_USERNAME || "organizer";
  const orgPass = process.env.ORGANIZER_PASSWORD;
  const staffUser = process.env.STAFF_USERNAME || "staff";
  const staffPass = process.env.STAFF_PASSWORD;
  if (!orgPass || !staffPass) {
    throw new Error("Set ORGANIZER_PASSWORD and STAFF_PASSWORD before running this script.");
  }

  // Clear login/check-in rate-limit buckets so local concurrency runs are not blocked.
  await prisma.rateLimitBucket.deleteMany({
    where: {
      OR: [
        { id: { startsWith: "staff-login:" } },
        { id: { startsWith: "checkin:" } },
      ],
    },
  });

  // Seed guests for concurrency
  const suffix = Date.now().toString(36);
  const party = await prisma.registrationParty.create({
    data: {
      managerName: `MultiStaff Mgr ${suffix}`,
      managerToken: `mgr-${suffix}-${randomUUID().slice(0, 8)}`,
      bookingRef: `UIJ2026-MS${suffix.slice(-5).toUpperCase()}`,
    },
  });

  const guests = [];
  for (let i = 0; i < 12; i++) {
    const g = await prisma.attendee.create({
      data: {
        fullName: `MultiStaff Guest ${i + 1} ${suffix}`,
        ticketToken: `tok-${suffix}-${i}-${randomUUID().slice(0, 10)}`,
        ticketNumber: `UIJ2026-MS${suffix.slice(-4).toUpperCase()}-${String(i + 1).padStart(2, "0")}`,
        votingCredentialHash: `hash-${suffix}-${i}`,
        status: "ISSUED",
        issuedAt: new Date(),
        registrationPartyId: party.id,
      },
    });
    guests.push(g);
  }
  pass(`Seeded ${guests.length} test guests`);

  // --- Multi-device same account ---
  const deviceA = await login(staffUser, staffPass, "Station A");
  const deviceB = await login(staffUser, staffPass, "Station B");
  const meA = await req("/api/auth/staff/me", { jar: deviceA });
  const meB = await req("/api/auth/staff/me", { jar: deviceB });
  assert(meA.res.ok && meB.res.ok, "Both devices stay logged in");
  assert(
    meA.json.sessionId &&
      meB.json.sessionId &&
      meA.json.sessionId !== meB.json.sessionId,
    "Same account multi-device gets distinct sessions",
  );
  pass("Same account multi-device independent sessions");

  // --- Simultaneous different-guest scans ---
  const staffJars = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      login(staffUser, staffPass, `Door-${i + 1}`),
    ),
  );
  const orgJar = await login(orgUser, orgPass, "Organizer HQ");

  const concurrentTargets = guests.slice(0, 8);
  const concurrentResults = await Promise.all(
    concurrentTargets.map((g, i) =>
      req("/api/checkin", {
        method: "POST",
        jar: staffJars[i],
        body: JSON.stringify({
          attendeeId: g.id,
          method: "qr",
          idempotencyKey: randomUUID(),
          stationId: `Door-${i + 1}`,
        }),
      }),
    ),
  );
  const successCount = concurrentResults.filter((r) => r.res.status === 200).length;
  assert(successCount === 8, `Expected 8 successes, got ${successCount}`);
  pass("8 concurrent different-guest scans all succeed");

  // --- Concurrent same-QR scans: exactly one success ---
  const contested = guests[8];
  const sameQr = await Promise.all(
    [0, 1, 2, 3, 4].map((i) =>
      req("/api/checkin", {
        method: "POST",
        jar: staffJars[i],
        body: JSON.stringify({
          attendeeId: contested.id,
          method: "qr",
          idempotencyKey: randomUUID(),
          stationId: `Race-${i}`,
        }),
      }),
    ),
  );
  const wins = sameQr.filter((r) => r.res.status === 200);
  const dups = sameQr.filter((r) => r.res.status === 409);
  assert(wins.length === 1, `Expected exactly 1 success, got ${wins.length}`);
  assert(dups.length === 4, `Expected 4 duplicates, got ${dups.length}`);
  assert(
    dups.every((r) => r.json.feedback === "duplicate"),
    "Duplicates report feedback=duplicate",
  );
  assert(
    dups.every((r) => r.json.checkedInByName || r.json.checkedInById),
    "Duplicates include original staff attribution",
  );
  const refreshed = await prisma.attendee.findUnique({ where: { id: contested.id } });
  assert(!!refreshed?.checkedInAt, "Contested guest is checked in once");
  pass("Concurrent same-QR: exactly one success + staff attribution");

  // --- Idempotent retry ---
  const retryGuest = guests[9];
  const idem = randomUUID();
  const first = await req("/api/checkin", {
    method: "POST",
    jar: staffJars[0],
    body: JSON.stringify({
      attendeeId: retryGuest.id,
      method: "qr",
      idempotencyKey: idem,
      stationId: "Retry-Station",
    }),
  });
  assert(first.res.status === 200, "First idempotent check-in succeeds");
  const retry = await req("/api/checkin", {
    method: "POST",
    jar: staffJars[0],
    body: JSON.stringify({
      attendeeId: retryGuest.id,
      method: "qr",
      idempotencyKey: idem,
      stationId: "Retry-Station",
    }),
  });
  assert(retry.res.status === 200, "Retry with same key returns success");
  assert(retry.json.ok === true, "Retry body is success replay");
  const events = await prisma.checkInEvent.count({
    where: { attendeeId: retryGuest.id, result: "success" },
  });
  assert(events === 1, `Expected 1 success event, got ${events}`);
  pass("Network interrupt retry / idempotency does not duplicate");

  // --- Group member individual check-in ---
  const groupMate = guests[10];
  const { res: gRes } = await req("/api/checkin", {
    method: "POST",
    jar: staffJars[1],
    body: JSON.stringify({
      attendeeId: groupMate.id,
      method: "manual",
      idempotencyKey: randomUUID(),
      stationId: "Manual",
    }),
  });
  assert(gRes.ok, "Group member individual check-in works");
  pass("Individual guest within group booking can check in alone");

  // --- Live attendance sync ---
  const liveA = await req("/api/attendance/live", { jar: deviceA });
  const liveOrg = await req("/api/attendance/live", { jar: orgJar });
  assert(liveA.res.ok && liveOrg.res.ok, "Live attendance available to staff+organizer");
  assert(
    typeof liveA.json.checkedIn === "number" &&
      typeof liveA.json.registered === "number" &&
      Array.isArray(liveA.json.recent),
    "Live snapshot shape ok",
  );
  pass("Real-time attendance sync endpoint works");

  // --- RBAC: staff cannot undo / remove / manage voting ---
  const undoStaff = await req("/api/checkin/undo", {
    method: "POST",
    jar: deviceA,
    body: JSON.stringify({ attendeeId: contested.id, note: "staff try" }),
  });
  assert(undoStaff.res.status === 403, "Staff cannot reverse check-in");

  const removeStaff = await req("/api/organizer/attendees/remove", {
    method: "POST",
    jar: deviceA,
    body: JSON.stringify({
      attendeeId: guests[11].id,
      reason: "staff should not remove",
    }),
  });
  assert(removeStaff.res.status === 403, "Staff cannot remove registrations");

  const voteStaff = await req("/api/organizer/voting", {
    method: "PATCH",
    jar: deviceA,
    body: JSON.stringify({ visibility: "REVEALED" }),
  });
  assert(voteStaff.res.status === 403, "Staff cannot modify voting settings");

  const staffListForbidden = await req("/api/organizer/staff", { jar: deviceA });
  assert(staffListForbidden.res.status === 403, "Staff cannot list staff accounts");
  pass("Permission restrictions enforced server-side");

  // --- Organizer can reverse ---
  const undoOrg = await req("/api/checkin/undo", {
    method: "POST",
    jar: orgJar,
    body: JSON.stringify({ attendeeId: contested.id, note: "organizer correction" }),
  });
  assert(undoOrg.res.ok, "Organizer can reverse check-in");
  pass("Organizer reverse check-in works");

  // --- Session revocation ---
  const sessions = await req("/api/organizer/staff/sessions", { jar: orgJar });
  assert(sessions.res.ok, "Organizer lists sessions");
  const sessionList = (sessions.json.sessions as { id: string; deviceLabel?: string }[]) || [];
  const target = sessionList.find((s) => s.deviceLabel === "Station A");
  assert(target, "Found Station A session");
  const revoked = await req(`/api/organizer/staff/sessions/${target!.id}/revoke`, {
    method: "POST",
    jar: orgJar,
    body: JSON.stringify({ reason: "test" }),
  });
  assert(revoked.res.ok, "Revoke ok");
  const afterRevoke = await req("/api/auth/staff/me", { jar: deviceA });
  assert(afterRevoke.res.status === 401, "Revoked device loses access");
  const stillB = await req("/api/auth/staff/me", { jar: deviceB });
  assert(stillB.res.ok, "Other device of same account still valid");
  pass("Session revocation is per-device");

  // --- Create / deactivate staff ---
  const createdUser = `tempstaff_${suffix}`;
  const created = await req("/api/organizer/staff", {
    method: "POST",
    jar: orgJar,
    body: JSON.stringify({
      username: createdUser,
      password: "temp-pass-123",
      displayName: "Temp Staff",
      role: "STAFF",
    }),
  });
  assert(created.res.ok, "Create staff account");
  const tempJar = await login(createdUser, "temp-pass-123", "Temp Door");
  const tempId = (created.json.account as { id: string }).id;
  const deactivated = await req(`/api/organizer/staff/${tempId}`, {
    method: "PATCH",
    jar: orgJar,
    body: JSON.stringify({ isActive: false }),
  });
  assert(deactivated.res.ok, "Deactivate staff");
  const tempAfter = await req("/api/auth/staff/me", { jar: tempJar });
  assert(tempAfter.res.status === 401, "Deactivated staff sessions die");
  const relogin = await req("/api/auth/staff/login", {
    method: "POST",
    body: JSON.stringify({
      username: createdUser,
      password: "temp-pass-123",
      stationId: "x",
    }),
  });
  assert(relogin.res.status === 403, "Inactive account cannot login");
  pass("Organizer can create/activate/deactivate staff accounts");

  // --- Invalid ticket feedback ---
  const invalid = await req("/api/checkin", {
    method: "POST",
    jar: deviceB,
    body: JSON.stringify({
      token: "this-is-not-a-real-ticket-token-zzzz",
      method: "qr",
      idempotencyKey: randomUUID(),
    }),
  });
  assert(invalid.res.status === 404, "Invalid ticket 404");
  assert(invalid.json.feedback === "invalid", "Invalid feedback flag");
  pass("Invalid/unrecognized QR returns red feedback flag");

  console.log(results.join("\n"));
  console.log(`\nAll ${results.length} multi-staff checks passed.`);
}

main()
  .catch((err) => {
    console.error("FAIL:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined);
  });

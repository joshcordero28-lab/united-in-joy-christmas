/**
 * Post-event archive checks against a running server + shared Postgres.
 * Leaves archive mode ON at the end, matching the closed-event default.
 *
 * Usage: BASE_URL=http://127.0.0.1:3000 npx tsx scripts/test-event-archive.ts
 */
import { PrismaClient } from "@prisma/client";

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
): Promise<{ res: Response; text: string; json: Record<string, unknown> }> {
  const headers = new Headers(opts.headers || {});
  if (opts.jar && opts.jar.size) headers.set("cookie", cookieHeader(opts.jar));
  if (opts.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  const res = await fetch(`${BASE}${path}`, { ...opts, headers, redirect: "manual" });
  if (opts.jar) storeCookies(opts.jar, res);
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }
  return { res, text, json };
}

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

async function counts() {
  const [attendees, checkIns, votes, liveVotes, draws, audits] = await Promise.all([
    prisma.attendee.count(),
    prisma.checkInEvent.count(),
    prisma.audienceVote.count(),
    prisma.livePollVote.count(),
    prisma.raffleDraw.count(),
    prisma.auditLog.count(),
  ]);
  return { attendees, checkIns, votes, liveVotes, draws, audits };
}

async function main() {
  const organizerUser = requireEnv("ORGANIZER_USERNAME");
  const organizerPass = requireEnv("ORGANIZER_PASSWORD");
  const staffUser = requireEnv("STAFF_USERNAME");
  const staffPass = requireEnv("STAFF_PASSWORD");

  await prisma.eventConfig.update({
    where: { id: "default" },
    data: { archiveMode: false },
  });

  const guestJar: Jar = new Map();
  const beforeLogin = await req("/api/auth/voter/login", {
    method: "POST",
    jar: guestJar,
    body: JSON.stringify({ guestCode: "not-a-real-guest-code" }),
  });
  assert(beforeLogin.res.status === 401 || beforeLogin.res.status === 400, "open event still validates guest login");

  const staffJar: Jar = new Map();
  const staffLoginOpen = await req("/api/auth/staff/login", {
    method: "POST",
    jar: staffJar,
    body: JSON.stringify({ username: staffUser, password: staffPass }),
  });
  assert(staffLoginOpen.res.ok, "staff can sign in while the event is open");

  const before = await counts();

  await prisma.eventConfig.update({
    where: { id: "default" },
    data: { archiveMode: true },
  });
  // Archive cache is under one second.
  await new Promise((resolve) => setTimeout(resolve, 900));

  const home = await req("/");
  assert(home.res.status === 200, "closure page loads");
  assert(home.text.includes("Thank you for celebrating with us!"), "closure thank-you is shown");
  assert(home.text.includes("The event website is now closed."), "closure sentence is shown");
  assert(!home.text.includes("Find My Ticket"), "closure page hides ticket links");
  assert(!/Register/.test(home.text), "closure page hides registration");
  const robotsHeader = home.res.headers.get("x-robots-tag") || "";
  assert(
    robotsHeader.includes("noindex") || home.text.includes("noindex"),
    "closure page is noindex",
  );
  assert(home.res.headers.get("cache-control")?.includes("no-store"), "closure page is not publicly cached");

  for (const path of [
    "/register",
    "/find",
    "/ticket",
    "/ticket/legacy-qr-token",
    "/manage",
    "/vote",
    "/competitions",
    "/raffle/live",
    "/live-vote/shared-qr-poll",
    "/live-vote/shared-qr-poll/projector",
    "/staff",
    "/guide",
  ]) {
    let current = path;
    let final = await req(current);
    for (let hop = 0; hop < 4 && final.res.status >= 300 && final.res.status < 400; hop++) {
      const location = final.res.headers.get("location") || "";
      current = location.startsWith("http") ? new URL(location).pathname : location.split("#")[0] || "/";
      final = await req(current || "/");
    }
    assert(final.res.status === 200, `${path} ends on the closure page, got ${final.res.status}`);
    assert(final.text.includes("The event website is now closed."), `${path} shows the closure message`);
    assert(!final.text.includes("Find My Ticket"), `${path} does not reopen ticket lookup`);
  }

  const publicApis: Array<[string, RequestInit]> = [
    ["/api/public/guests", {}],
    ["/api/public/nav", {}],
    ["/api/raffle/live", {}],
    ["/api/live-voting/shared-qr-poll", {}],
    ["/api/competitions", {}],
    ["/api/vote", {}],
    ["/api/register", { method: "POST", body: JSON.stringify({ managerName: "Archive Probe" }) }],
    ["/api/booking/lookup", { method: "POST", body: JSON.stringify({ code: "UIJ2026-00001" }) }],
    ["/api/auth/voter/login", { method: "POST", body: JSON.stringify({ guestCode: "previous-guest-session" }) }],
    ["/api/ticket/view", { method: "POST", body: JSON.stringify({ token: "previous-ticket-token" }) }],
    ["/api/manage/view", { method: "POST", body: JSON.stringify({ managerToken: "previous-manager-token" }) }],
    ["/api/checkin", { method: "POST", body: JSON.stringify({ token: "previous-ticket-token" }) }],
    ["/api/live-voting/shared-qr-poll/vote", { method: "POST", body: JSON.stringify({ choiceId: "x" }) }],
  ];
  for (const [path, init] of publicApis) {
    const result = await req(path, { ...init, jar: guestJar });
    assert(result.res.status === 403 || result.res.status === 401, `${path} rejected, got ${result.res.status}`);
    assert(!/fullName|votingCredential|managerToken|contactPhone/.test(result.text), `${path} leaked guest data`);
    assert(result.res.headers.get("cache-control")?.includes("no-store"), `${path} is not cached`);
  }

  const staffBlocked = await req("/api/auth/staff/login", {
    method: "POST",
    body: JSON.stringify({ username: staffUser, password: staffPass }),
  });
  assert(staffBlocked.res.status === 403, "staff login is closed while archived");

  const staffCheckin = await req("/api/checkin", {
    method: "POST",
    jar: staffJar,
    body: JSON.stringify({ token: "previous-ticket-token" }),
  });
  assert(staffCheckin.res.status === 403, "existing staff session cannot check guests in");

  const staffSearch = await req("/api/attendees/search?q=a", { jar: staffJar });
  assert(staffSearch.res.status === 403 || staffSearch.res.status === 401, "staff cannot search guests while archived");

  const unauthDash = await req("/api/organizer/dashboard");
  assert(unauthDash.res.status === 403 || unauthDash.res.status === 401, "dashboard stays private");
  assert(!unauthDash.text.includes("fullName"), "unauthenticated dashboard does not list guests");

  const organizerJar: Jar = new Map();
  const organizerLogin = await req("/api/auth/staff/login", {
    method: "POST",
    jar: organizerJar,
    body: JSON.stringify({ username: organizerUser, password: organizerPass }),
  });
  assert(organizerLogin.res.ok, "organizer can sign in while archived");

  const dash = await req("/api/organizer/dashboard", { jar: organizerJar });
  assert(dash.res.ok, "organizer can review the dashboard");
  const event = dash.json.event as { archiveMode?: boolean } | undefined;
  assert(event?.archiveMode === true, "dashboard reports archive mode");

  const exportRes = await req("/api/organizer/export?type=attendees", { jar: organizerJar });
  assert(exportRes.res.ok, "organizer can export historical guests");
  assert(exportRes.res.headers.get("cache-control")?.includes("no-store"), "exports are not publicly cached");

  const audit = await req("/api/organizer/audit", { jar: organizerJar });
  assert(audit.res.ok, "organizer can review audit logs");

  const mutation = await req("/api/organizer/config", {
    method: "PATCH",
    jar: organizerJar,
    body: JSON.stringify({ registrationOpen: true }),
  });
  assert(mutation.res.status === 403, "archived records reject organizer edits");

  const badReopen = await req("/api/organizer/archive", {
    method: "POST",
    jar: organizerJar,
    body: JSON.stringify({ archiveMode: false, confirmPhrase: "please" }),
  });
  assert(badReopen.res.status === 400, "reopen requires the confirmation phrase");

  const staffReopen = await req("/api/organizer/archive", {
    method: "POST",
    jar: staffJar,
    body: JSON.stringify({ archiveMode: false, confirmPhrase: "REOPEN EVENT" }),
  });
  assert(staffReopen.res.status === 403 || staffReopen.res.status === 401, "staff cannot reopen the event");

  const after = await counts();
  assert(after.attendees === before.attendees, "guest records were not deleted");
  assert(after.checkIns === before.checkIns, "check-in history was not changed");
  assert(after.votes === before.votes, "audience votes were not changed");
  assert(after.liveVotes === before.liveVotes, "live ballots were not changed");
  assert(after.draws === before.draws, "raffle draws were not changed");

  const robots = await req("/robots.txt");
  assert(robots.res.ok && robots.text.includes("Disallow: /"), "robots.txt blocks indexing");
  const sitemap = await req("/sitemap.xml");
  assert(sitemap.res.ok, "sitemap responds");
  assert(!sitemap.text.includes("/register") && !sitemap.text.includes("/ticket"), "sitemap omits event pages");

  const stillArchived = await prisma.eventConfig.findUnique({ where: { id: "default" } });
  assert(stillArchived?.archiveMode === true, "archive mode stays on");

  console.log("PASS: event archive closes public access and keeps organizer records readable");
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

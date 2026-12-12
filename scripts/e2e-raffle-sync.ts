/**
 * Multi-browser-context sync check for Live Grand Raffle (Playwright).
 * Usage: BASE_URL=http://127.0.0.1:3000 npx tsx scripts/e2e-raffle-sync.ts
 */
import { chromium } from "playwright";
import { randomInt } from "crypto";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";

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

async function api(
  path: string,
  opts: RequestInit & { jar?: Jar } = {},
) {
  const headers = new Headers(opts.headers || {});
  if (opts.jar?.size) headers.set("cookie", cookieHeader(opts.jar));
  if (opts.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const res = await fetch(`${BASE}${path}`, { ...opts, headers });
  if (opts.jar) storeCookies(opts.jar, res);
  return { res, json: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

async function main() {
  const orgUser = process.env.ORGANIZER_USERNAME || "organizer";
  const orgPass = process.env.ORGANIZER_PASSWORD;
  if (!orgPass) {
    throw new Error("Set ORGANIZER_PASSWORD before running this script.");
  }
  const jar: Jar = new Map();
  const login = await api("/api/auth/staff/login", {
    method: "POST",
    jar,
    body: JSON.stringify({ username: orgUser, password: orgPass, stationId: "e2e-raffle" }),
  });
  if (!login.res.ok) throw new Error(`login failed: ${JSON.stringify(login.json)}`);

  const stamp = Date.now();
  await api("/api/organizer/raffle/reset", {
    method: "POST",
    jar,
    body: JSON.stringify({ confirmation: "RESET RAFFLE" }),
  });

  // Prefer an already checked-in guest when capacity is tight.
  const eligible = await api("/api/organizer/raffle/eligible", { jar });
  if ((eligible.json.total as number) < 1) {
    const reg = await api("/api/register", {
      method: "POST",
      body: JSON.stringify({
        fullName: `E2E Raffle ${stamp}`,
        phone: `08${randomInt(10000000, 99999999)}`,
        confirmNewPerson: true,
      }),
    });
    if (!reg.res.ok) throw new Error(`register: ${JSON.stringify(reg.json)}`);
    const token = String(reg.json.ticketToken);
    await api("/api/checkin", {
      method: "POST",
      jar,
      body: JSON.stringify({
        token,
        method: "manual",
        idempotencyKey: `e2e-${stamp}`,
      }),
    });
  }

  await api("/api/organizer/raffle/settings", {
    method: "PATCH",
    jar,
    body: JSON.stringify({
      eligibilityMode: "CHECKED_IN_ONLY",
      animationDurationMs: 8000,
      countdownMs: 2000,
    }),
  });

  const prize = await api("/api/organizer/raffle/prizes", {
    method: "POST",
    jar,
    body: JSON.stringify({ name: `E2E Prize ${stamp}`, quantity: 1 }),
  });
  if (!prize.res.ok) throw new Error(`prize: ${JSON.stringify(prize.json)}`);
  const prizeId = (prize.json.prize as { id: string }).id;

  const browser = await chromium.launch({ headless: true });
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const ctxB = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();

  await Promise.all([
    pageA.goto(`${BASE}/raffle/live`, { waitUntil: "domcontentloaded" }),
    pageB.goto(`${BASE}/raffle/live`, { waitUntil: "domcontentloaded" }),
  ]);
  await Promise.all([
    pageA.waitForSelector("text=Live Grand Raffle", { timeout: 15_000 }),
    pageB.waitForSelector("text=Live Grand Raffle", { timeout: 15_000 }),
  ]);

  const start = await api("/api/organizer/raffle/draw/start", {
    method: "POST",
    jar,
    body: JSON.stringify({
      prizeId,
      idempotencyKey: `e2e-draw-${stamp}`,
    }),
  });
  if (!start.res.ok) throw new Error(`start: ${JSON.stringify(start.json)}`);
  const expected = (start.json.draw as { organizerWinnerDisplayName: string })
    .organizerWinnerDisplayName;
  const revealAt = new Date(
    (start.json.draw as { revealAt: string }).revealAt,
  ).getTime();

  // Wait for reveal on both pages (server timeline + poll slack).
  const waitMs = Math.max(12_000, revealAt - Date.now() + 5_000);
  try {
    await Promise.all([
      pageA.waitForFunction(
        (name) => {
          const t = document.body.innerText.toLowerCase();
          return t.includes("congratulation") && t.includes(name.toLowerCase());
        },
        expected,
        { timeout: waitMs },
      ),
      pageB.waitForFunction(
        (name) => {
          const t = document.body.innerText.toLowerCase();
          return t.includes("congratulation") && t.includes(name.toLowerCase());
        },
        expected,
        { timeout: waitMs },
      ),
    ]);
  } catch (err) {
    const pub = await api("/api/raffle/live");
    console.error("public snapshot at failure", JSON.stringify(pub.json.activeDraw));
    console.error("pageA", (await pageA.innerText("body")).slice(0, 500));
    console.error("pageB", (await pageB.innerText("body")).slice(0, 500));
    throw err;
  }

  const textA = await pageA.innerText("body");
  const textB = await pageB.innerText("body");
  if (!textA.includes(expected) || !textB.includes(expected)) {
    throw new Error("Viewers did not show the same winner");
  }

  console.log(`PASS: both viewers showed winner “${expected}”`);
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

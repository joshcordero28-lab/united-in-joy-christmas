/**
 * Capture Live Raffle screenshots + short sync recording for the delivery report.
 * Usage: BASE_URL=http://127.0.0.1:3000 MEDIA_DIR=... npx tsx scripts/capture-raffle-media.ts
 */
import { chromium } from "playwright";
import { mkdirSync } from "fs";
import { join } from "path";
import { randomInt } from "crypto";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";
const MEDIA =
  process.env.MEDIA_DIR ||
  "/cursor/stores/bc-b21247dd-712c-46d7-bdd0-dbb00166008f/media/raffle";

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
function cookieHeader(jar: Jar) {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}
async function api(path: string, opts: RequestInit & { jar?: Jar } = {}) {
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
  mkdirSync(MEDIA, { recursive: true });
  const jar: Jar = new Map();
  const login = await api("/api/auth/staff/login", {
    method: "POST",
    jar,
    body: JSON.stringify({
      username: process.env.ORGANIZER_USERNAME || "organizer",
      password: process.env.ORGANIZER_PASSWORD || "organizer-pass",
      stationId: "media-capture",
    }),
  });
  if (!login.res.ok) throw new Error("login failed");

  await api("/api/organizer/raffle/reset", {
    method: "POST",
    jar,
    body: JSON.stringify({ confirmation: "RESET RAFFLE" }),
  });
  await api("/api/organizer/raffle/settings", {
    method: "PATCH",
    jar,
    body: JSON.stringify({
      eligibilityMode: "CHECKED_IN_ONLY",
      animationDurationMs: 9000,
      countdownMs: 3000,
    }),
  });

  // Tiny PNG data URL for prize image demo
  const tinyPng =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+7AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH26AAAAAElFTkSuQmCC";
  const prize = await api("/api/organizer/raffle/prizes", {
    method: "POST",
    jar,
    body: JSON.stringify({
      name: "Christmas Hamper",
      quantity: 1,
      imageDataUrl: tinyPng,
    }),
  });
  const prizeId = (prize.json.prize as { id: string }).id;

  const browser = await chromium.launch({ headless: true });

  // Organizer dashboard
  const orgCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const orgPage = await orgCtx.newPage();
  // Seed session cookie into browser
  const cookieStr = cookieHeader(jar);
  for (const part of cookieStr.split("; ")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    await orgCtx.addCookies([
      {
        name: part.slice(0, eq),
        value: part.slice(eq + 1),
        domain: "127.0.0.1",
        path: "/",
      },
    ]);
  }
  await orgPage.goto(`${BASE}/organizer`, { waitUntil: "networkidle" });
  await orgPage.waitForTimeout(1500);
  await orgPage.locator("#guide-live-raffle").scrollIntoViewIfNeeded();
  await orgPage.waitForTimeout(500);
  await orgPage.screenshot({
    path: join(MEDIA, "organizer-live-raffle-desktop.png"),
    fullPage: false,
  });

  // Public waiting (desktop projector + mobile)
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const deskPage = await desk.newPage();
  const mobPage = await mobile.newPage();
  await Promise.all([
    deskPage.goto(`${BASE}/raffle/live`, { waitUntil: "networkidle" }),
    mobPage.goto(`${BASE}/raffle/live`, { waitUntil: "networkidle" }),
  ]);
  await deskPage.waitForTimeout(800);
  await deskPage.screenshot({ path: join(MEDIA, "public-waiting-desktop.png") });
  await mobPage.screenshot({ path: join(MEDIA, "public-waiting-mobile.png") });

  // Start draw + record both viewers
  const recDesk = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: MEDIA, size: { width: 1280, height: 720 } },
  });
  const recMob = await browser.newContext({
    viewport: { width: 390, height: 844 },
    recordVideo: { dir: MEDIA, size: { width: 390, height: 844 } },
  });
  const v1 = await recDesk.newPage();
  const v2 = await recMob.newPage();
  await Promise.all([
    v1.goto(`${BASE}/raffle/live`, { waitUntil: "domcontentloaded" }),
    v2.goto(`${BASE}/raffle/live`, { waitUntil: "domcontentloaded" }),
  ]);

  const start = await api("/api/organizer/raffle/draw/start", {
    method: "POST",
    jar,
    body: JSON.stringify({
      prizeId,
      idempotencyKey: `media-${Date.now()}-${randomInt(1e6)}`,
    }),
  });
  if (!start.res.ok) throw new Error(`start failed ${JSON.stringify(start.json)}`);
  const expected = (start.json.draw as { organizerWinnerDisplayName: string })
    .organizerWinnerDisplayName;
  const revealAt = new Date((start.json.draw as { revealAt: string }).revealAt).getTime();

  // Countdown screenshot (~1s in)
  await v1.waitForTimeout(1200);
  await v1.screenshot({ path: join(MEDIA, "public-countdown-desktop.png") });
  await v2.screenshot({ path: join(MEDIA, "public-countdown-mobile.png") });

  // Shuffle screenshot (~4s in)
  await v1.waitForTimeout(2800);
  await v1.screenshot({ path: join(MEDIA, "public-shuffle-desktop.png") });
  await v2.screenshot({ path: join(MEDIA, "public-shuffle-mobile.png") });

  const remain = Math.max(1000, revealAt - Date.now() + 1500);
  await v1.waitForFunction(
    (name) => {
      const t = document.body.innerText.toLowerCase();
      return t.includes("congratulation") && t.includes(name.toLowerCase());
    },
    expected,
    { timeout: remain + 8000 },
  );
  await v1.waitForTimeout(600);
  await v1.screenshot({ path: join(MEDIA, "public-winner-desktop.png") });
  await v2.screenshot({ path: join(MEDIA, "public-winner-mobile.png") });

  // Hold for video
  await v1.waitForTimeout(2500);
  const vid1 = await v1.video()?.path();
  const vid2 = await v2.video()?.path();
  await recDesk.close();
  await recMob.close();

  // Rename primary recording
  const { copyFileSync, existsSync, renameSync } = await import("fs");
  if (vid1 && existsSync(vid1)) {
    copyFileSync(vid1, join(MEDIA, "draw-sync-two-viewers.webm"));
  }
  if (vid2 && existsSync(vid2)) {
    copyFileSync(vid2, join(MEDIA, "draw-sync-mobile-viewer.webm"));
  }

  console.log(JSON.stringify({ MEDIA, expected, vid1, vid2 }, null, 2));
  await browser.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

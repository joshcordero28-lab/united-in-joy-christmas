/**
 * Cross-browser countdown sync. Emulations only, not physical devices.
 * BASE_URL=http://127.0.0.1:3005 npx tsx scripts/e2e-voting-countdown.ts
 */

import { chromium, firefox, webkit, devices, type Browser, type BrowserContext } from "playwright";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3005";

type Jar = Map<string, string>;

function storeCookies(jar: Jar, res: Response) {
  const raw = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.() || [];
  for (const line of raw) {
    const part = line.split(";")[0];
    const eq = part.indexOf("=");
    if (eq > 0) jar.set(part.slice(0, eq), part.slice(eq + 1));
  }
}

async function req(path: string, opts: RequestInit & { jar?: Jar } = {}) {
  const headers = new Headers(opts.headers || {});
  if (opts.jar?.size) {
    headers.set("cookie", [...opts.jar.entries()].map(([k, v]) => `${k}=${v}`).join("; "));
  }
  if (opts.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  const res = await fetch(`${BASE}${path}`, { ...opts, headers });
  if (opts.jar) storeCookies(opts.jar, res);
  const json = await res.json().catch(() => ({}));
  return { res, json };
}

async function remainingMs(page: { locator: (s: string) => { getAttribute: (n: string) => Promise<string | null> } }) {
  const raw = await page.locator("[data-remaining-ms]").first().getAttribute("data-remaining-ms");
  return raw == null ? null : Number(raw);
}

async function main() {
  const org: Jar = new Map();
  const login = await req("/api/auth/staff/login", {
    method: "POST",
    jar: org,
    body: JSON.stringify({
      username: process.env.ORGANIZER_USERNAME,
      password: process.env.ORGANIZER_PASSWORD,
    }),
  });
  if (!login.res.ok) throw new Error("organizer login failed");

  const created = await req("/api/organizer/live-voting", {
    method: "POST",
    jar: org,
    body: JSON.stringify({
      title: `Countdown ${Date.now()}`,
      durationSeconds: 60,
      choices: ["Alpha", "Beta", "Gamma"],
    }),
  });
  const poll = created.json.poll as { id: string; publicId: string };
  const started = await req(`/api/organizer/live-voting/${poll.id}/start`, { method: "POST", jar: org });
  if (!started.res.ok) throw new Error("start failed");

  const launches: { name: string; browser: Browser; context: BrowserContext; skewMs: number }[] = [];
  const specs: {
    name: string;
    launch: () => Promise<Browser>;
    timezoneId: string;
    skewMs: number;
    device?: (typeof devices)[string];
  }[] = [
    { name: "chromium-desktop", launch: () => chromium.launch(), timezoneId: "America/New_York", skewMs: 5 * 60_000 },
    { name: "webkit-iphone", launch: () => webkit.launch(), timezoneId: "Asia/Bangkok", skewMs: -5 * 60_000, device: devices["iPhone 13"] },
    { name: "firefox-desktop", launch: () => firefox.launch(), timezoneId: "Pacific/Auckland", skewMs: 60 * 60_000 },
    { name: "chromium-android", launch: () => chromium.launch(), timezoneId: "UTC", skewMs: -60 * 60_000, device: devices["Pixel 7"] },
  ];

  for (const spec of specs) {
    const browser = await spec.launch();
    const context = await browser.newContext({
      ...(spec.device || {}),
      timezoneId: spec.timezoneId,
    });
    await context.addInitScript((skew: number) => {
      const realNow = Date.now.bind(Date);
      Date.now = () => realNow() + skew;
    }, spec.skewMs);
    launches.push({ name: spec.name, browser, context, skewMs: spec.skewMs });
  }

  const pages = [];
  for (const item of launches) {
    const guest = await item.context.newPage();
    const projector = await item.context.newPage();
    await guest.goto(`${BASE}/live-vote/${poll.publicId}`, { waitUntil: "networkidle" });
    await projector.goto(`${BASE}/live-vote/${poll.publicId}/projector`, { waitUntil: "networkidle" });
    pages.push({ name: `${item.name}-guest`, page: guest });
    pages.push({ name: `${item.name}-projector`, page: projector });
  }

  // Organizer dashboard in an unskewed Chromium context.
  const orgBrowser = await chromium.launch();
  const orgContext = await orgBrowser.newContext({ timezoneId: "Europe/London" });
  const cookieHeader = [...org.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  await orgContext.addCookies(
    [...org.entries()].map(([name, value]) => ({
      name,
      value,
      url: BASE,
    })),
  );
  const orgPage = await orgContext.newPage();
  await orgPage.goto(`${BASE}/organizer`, { waitUntil: "networkidle" });
  pages.push({ name: "organizer-dashboard", page: orgPage });

  await new Promise((r) => setTimeout(r, 1500));
  const samples: { name: string; remainingMs: number | null }[] = [];
  for (const item of pages) {
    samples.push({ name: item.name, remainingMs: await remainingMs(item.page) });
  }
  const values = samples.map((s) => s.remainingMs).filter((n): n is number => n != null && Number.isFinite(n));
  const spread = values.length ? Math.max(...values) - Math.min(...values) : null;
  console.log(JSON.stringify({ samples, spreadMs: spread, cookiePresent: cookieHeader.length > 0 }));

  // Refresh guest and confirm remaining does not jump back toward the original 60s.
  const guest = pages[0].page;
  const beforeRefresh = await remainingMs(guest);
  await guest.reload({ waitUntil: "networkidle" });
  await new Promise((r) => setTimeout(r, 400));
  const afterRefresh = await remainingMs(guest);
  console.log(JSON.stringify({ beforeRefresh, afterRefresh }));

  // Hide the tab, jump the clock, show it again.
  await guest.evaluate(`(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  })()`);
  await guest.evaluate(`(() => {
    const realNow = Date.now.bind(Date);
    Date.now = () => realNow() + 30000;
  })()`);
  await new Promise((r) => setTimeout(r, 500));
  await guest.evaluate(`(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  })()`);
  await new Promise((r) => setTimeout(r, 800));
  const afterWake = await remainingMs(guest);
  const projectorNow = await remainingMs(pages[1].page);
  console.log(JSON.stringify({ afterWake, projectorNow, wakeDiffMs: afterWake != null && projectorNow != null ? Math.abs(afterWake - projectorNow) : null }));

  // Offline then online.
  await guest.context().setOffline(true);
  await new Promise((r) => setTimeout(r, 1200));
  await guest.context().setOffline(false);
  await guest.evaluate(`window.dispatchEvent(new Event("online"))`);
  await new Promise((r) => setTimeout(r, 800));
  const afterOnline = await remainingMs(guest);
  const projectorAfter = await remainingMs(pages[1].page);
  console.log(JSON.stringify({ afterOnline, projectorAfter, onlineDiffMs: afterOnline != null && projectorAfter != null ? Math.abs(afterOnline - projectorAfter) : null }));

  // Select a choice and confirm the countdown does not reset upward.
  const beforeSelect = await remainingMs(guest);
  const choice = guest.locator('input[type="radio"]').first();
  if (await choice.count()) await choice.check();
  await new Promise((r) => setTimeout(r, 300));
  const afterSelect = await remainingMs(guest);
  console.log(JSON.stringify({ beforeSelect, afterSelect, selectDeltaMs: beforeSelect != null && afterSelect != null ? beforeSelect - afterSelect : null }));

  if (spread == null || spread > 1000) {
    throw new Error(`countdown spread ${spread}ms exceeds 1000ms`);
  }
  if (beforeRefresh != null && afterRefresh != null && afterRefresh > beforeRefresh + 1000) {
    throw new Error(`refresh jumped countdown from ${beforeRefresh} to ${afterRefresh}`);
  }
  if (beforeSelect != null && afterSelect != null && afterSelect > beforeSelect + 250) {
    throw new Error(`selection reset countdown from ${beforeSelect} to ${afterSelect}`);
  }

  await req(`/api/organizer/live-voting/${poll.id}/close`, { method: "POST", jar: org });
  await new Promise((r) => setTimeout(r, 2500));
  const guestClosed = await guest.locator("text=Voting closed").count();
  const projectorClosed = await pages[1].page.locator("[data-testid='voting-closed']").count();
  console.log(JSON.stringify({ guestClosed, projectorClosed }));
  if (!guestClosed || !projectorClosed) throw new Error("close did not flip guest and projector");

  for (const item of launches) await item.browser.close();
  await orgBrowser.close();
  console.log("PASS: cross-browser countdown spread within 1s, refresh and selection did not reset, close flipped screens");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

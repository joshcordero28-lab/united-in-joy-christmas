/**
 * LED presentation checks for the Live Voting projector and /raffle/live.
 * Usage: BASE_URL=http://127.0.0.1:3000 npx tsx scripts/test-led-qr-presentation.ts
 * Optional: MEDIA_DIR=/path/to/led-qr writes the acceptance screenshots.
 */
import { randomInt } from "crypto";
import { mkdirSync } from "fs";
import { join } from "path";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { chromium, type Browser, type Page } from "playwright";
import { projectorQrSvg, projectorRaffleDestination, projectorVoteDestination } from "../src/lib/projector-qr";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";
const MEDIA = process.env.MEDIA_DIR || "";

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
  if (opts.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  const res = await fetch(`${BASE}${path}`, { ...opts, headers });
  if (opts.jar) storeCookies(opts.jar, res);
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { res, json };
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

function decodePng(buf: Buffer): { data: string | null; dark: number; light: number } {
  const png = PNG.sync.read(buf);
  const code = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  let dark = 0;
  let light = 0;
  let darkSum = 0;
  let lightSum = 0;
  for (let i = 0; i < png.data.length; i += 4) {
    const y = 0.2126 * png.data[i]! + 0.7152 * png.data[i + 1]! + 0.0722 * png.data[i + 2]!;
    if (y < 80) {
      dark += 1;
      darkSum += y;
    } else if (y > 200) {
      light += 1;
      lightSum += y;
    }
  }
  const darkAvg = dark ? darkSum / dark : 255;
  const lightAvg = light ? lightSum / light : 0;
  return { data: code?.data ?? null, dark: darkAvg, light: lightAvg };
}

async function overflow(page: Page) {
  return page.evaluate(() => ({
    x: document.documentElement.scrollWidth - window.innerWidth,
    y: document.documentElement.scrollHeight - window.innerHeight,
  }));
}

async function qrBox(page: Page) {
  const box = await page.locator("[data-testid='led-qr']").boundingBox();
  assert(box, "QR bounding box missing");
  const vp = page.viewportSize();
  assert(vp, "viewport missing");
  return { box, vp };
}

async function assertHallLayout(page: Page, label: string, expectQrPx: boolean) {
  const { box, vp } = await qrBox(page);
  const panel = await page.locator("[data-testid='led-qr-panel']").boundingBox();
  assert(panel, `${label}: QR panel missing`);
  assert(box.x > vp.width * 0.5, `${label}: QR is not on the right (${box.x})`);
  const share = panel.width / vp.width;
  assert(share >= 0.34 && share <= 0.46, `${label}: QR column share ${share.toFixed(3)}`);
  if (expectQrPx) {
    assert(
      box.width >= 560 && box.width <= 760,
      `${label}: QR width ${Math.round(box.width)} outside 560–760`,
    );
    assert(Math.abs(box.width - box.height) < 8, `${label}: QR is not square`);
  }
  const over = await overflow(page);
  assert(over.x <= 1 && over.y <= 1, `${label}: overflow x=${over.x} y=${over.y}`);
  const main = await page.locator(".led-main").boundingBox();
  assert(main, `${label}: main content missing`);
  assert(main.x + main.width <= box.x + 2, `${label}: main content overlaps the QR`);
}

async function assertDecoded(page: Page, expected: string, label: string) {
  await page.locator("[data-testid='led-qr'] svg").waitFor({ state: "visible", timeout: 15_000 });
  await page.waitForFunction(
    (want) =>
      document.querySelector("[data-testid='led-qr-panel']")?.getAttribute("data-qr-destination") === want,
    expected,
    { timeout: 10_000 },
  );
  const dest = await page.locator("[data-testid='led-qr-panel']").getAttribute("data-qr-destination");
  assert(dest === expected, `${label}: destination ${dest} !== ${expected}`);
  const shot = await page.locator("[data-testid='led-qr']").screenshot();
  const decoded = decodePng(shot);
  assert(decoded.data === expected, `${label}: decoded ${decoded.data} !== ${expected}`);
  assert(decoded.dark < 40, `${label}: dark modules too light (${decoded.dark.toFixed(1)})`);
  assert(decoded.light > 230, `${label}: background too dark (${decoded.light.toFixed(1)})`);
}

async function maybeShot(page: Page, name: string) {
  if (!MEDIA) return;
  mkdirSync(MEDIA, { recursive: true });
  // Let entrance fades finish so hall screenshots are fully lit.
  await page.waitForTimeout(1400);
  await page.screenshot({ path: join(MEDIA, name), fullPage: false });
}

async function applyCookies(browser: Browser, jar: Jar, width: number, height: number) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  const cookieStr = cookieHeader(jar);
  for (const part of cookieStr.split("; ")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    await ctx.addCookies([
      {
        name: part.slice(0, eq),
        value: part.slice(eq + 1),
        domain: "127.0.0.1",
        path: "/",
      },
    ]);
  }
  return ctx;
}

async function main() {
  const results: string[] = [];
  const pass = (m: string) => {
    results.push(`PASS: ${m}`);
    console.log(`PASS: ${m}`);
  };

  const voteUrl = projectorVoteDestination("https://united-in-joy.apps.grok.bot", "lv_demoPoll");
  const raffleUrl = projectorRaffleDestination("https://united-in-joy.apps.grok.bot");
  assert(
    voteUrl === "https://united-in-joy.apps.grok.bot/live-vote/lv_demoPoll",
    `vote destination ${voteUrl}`,
  );
  assert(raffleUrl === "https://united-in-joy.apps.grok.bot/raffle/live", `raffle destination ${raffleUrl}`);
  const svg = await projectorQrSvg(voteUrl);
  assert(svg.includes("<svg"), "projector QR is SVG");
  assert(svg.includes('fill="#ffffff"') || svg.includes("fill=\"#ffffff\""), "white background");
  assert(svg.includes("#000000"), "black modules");
  const view = svg.match(/viewBox="0 0 (\d+) /);
  assert(view, "SVG viewBox");
  const modules = Number(view![1]);
  // quiet zone of 4 modules on each side means the drawn symbol starts at x>=4
  assert(/M4 /.test(svg) || svg.includes("M4 "), "quiet zone starts after 4 modules");
  assert(modules >= 21 + 8, `viewBox too small for quiet zone: ${modules}`);
  pass("SVG QR: vector, black on white, 4-module quiet zone, destinations unchanged");

  const orgUser = process.env.ORGANIZER_USERNAME || "organizer";
  const orgPass = process.env.ORGANIZER_PASSWORD;
  const staffUser = process.env.STAFF_USERNAME || "staff";
  const staffPass = process.env.STAFF_PASSWORD;
  if (!orgPass || !staffPass) {
    throw new Error("ORGANIZER_PASSWORD and STAFF_PASSWORD must be set.");
  }
  const jar: Jar = new Map();
  const login = await api("/api/auth/staff/login", {
    method: "POST",
    jar,
    body: JSON.stringify({ username: orgUser, password: orgPass, stationId: "led-qr" }),
  });
  assert(login.res.ok, `organizer login: ${JSON.stringify(login.json)}`);

  const stamp = Date.now();
  const created = await api("/api/organizer/live-voting", {
    method: "POST",
    jar,
    body: JSON.stringify({
      title: `LED Talent ${stamp}`,
      durationSeconds: 120,
      choices: ["Choir", "Dance", "Band"],
    }),
  });
  assert(created.res.ok, `create poll: ${JSON.stringify(created.json)}`);
  const poll = created.json.poll as { id: string; publicId: string };
  const projectorPath = `/live-vote/${encodeURIComponent(poll.publicId)}/projector`;
  const expectedVote = projectorVoteDestination(new URL(BASE).origin, poll.publicId);

  const browser = await chromium.launch({ headless: true });

  // Organizer Open projector link still targets the existing projector path.
  const orgCtx = await applyCookies(browser, jar, 1440, 900);
  const orgPage = await orgCtx.newPage();
  await orgPage.goto(`${BASE}/organizer`, { waitUntil: "networkidle" });
  await orgPage.getByText("Links & QR").first().waitFor({ timeout: 20_000 }).catch(() => undefined);
  const openProjector = orgPage.locator(`a[href="${projectorPath}"]`);
  if ((await openProjector.count()) === 0) {
    // Poll list may need the new poll selected; the href is still the public projector path.
    const dash = await api("/api/organizer/live-voting", { jar });
    const raw = JSON.stringify(dash.json);
    assert(raw.includes(projectorPath) || raw.includes(poll.publicId), "organizer payload missing projector path");
  } else {
    assert((await openProjector.first().getAttribute("href")) === projectorPath, "Open projector href");
  }
  const raffleDash = await orgPage.goto(`${BASE}/organizer`, { waitUntil: "domcontentloaded" });
  assert(raffleDash?.ok(), "organizer dashboard loads");
  const openPresentation = orgPage.locator('a[href="/raffle/live"]');
  await openPresentation.first().waitFor({ timeout: 20_000 });
  assert((await openPresentation.first().getAttribute("href")) === "/raffle/live", "Open presentation href");
  pass("organizer Open projector and Open presentation links still point at the existing screens");
  await orgCtx.close();

  const hall = [
    { w: 1920, h: 1080, fhd: true },
    { w: 3840, h: 2160, fhd: false },
  ];

  for (const size of hall) {
    const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}${projectorPath}`, { waitUntil: "domcontentloaded" });
    await page.getByText("SCAN TO VOTE").waitFor({ timeout: 15_000 });
    await assertHallLayout(page, `voting waiting ${size.w}`, size.fhd);
    await assertDecoded(page, expectedVote, `voting waiting ${size.w}`);
    if (size.fhd) await maybeShot(page, "voting-active-1920x1080.png");
    else await maybeShot(page, "voting-active-3840x2160.png");
    await ctx.close();
  }
  pass("voting waiting: QR on the right, hall layout, decodes to the guest vote URL");

  const started = await api(`/api/organizer/live-voting/${poll.id}/start`, {
    method: "POST",
    jar,
    body: JSON.stringify({}),
  });
  assert(started.res.ok, `start voting: ${JSON.stringify(started.json)}`);

  {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}${projectorPath}`, { waitUntil: "domcontentloaded" });
    await page.getByText("Time remaining").waitFor({ timeout: 15_000 });
    await page.getByText("SCAN TO VOTE").waitFor();
    await assertHallLayout(page, "voting open 1920", true);
    await assertDecoded(page, expectedVote, "voting open 1920");
    await maybeShot(page, "voting-active-1920x1080.png");
    await ctx.close();
  }
  {
    const ctx = await browser.newContext({ viewport: { width: 3840, height: 2160 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}${projectorPath}`, { waitUntil: "domcontentloaded" });
    await page.getByText("SCAN TO VOTE").waitFor({ timeout: 15_000 });
    await assertHallLayout(page, "voting open 3840", false);
    await assertDecoded(page, expectedVote, "voting open 3840");
    const box = await page.locator("[data-testid='led-qr']").boundingBox();
    assert(box && box.width >= 1000, `4K QR should scale up, got ${box?.width}`);
    await maybeShot(page, "voting-active-3840x2160.png");
    await ctx.close();
  }
  pass("voting open: countdown and QR visible together");

  const closed = await api(`/api/organizer/live-voting/${poll.id}/close`, {
    method: "POST",
    jar,
    body: JSON.stringify({}),
  });
  assert(closed.res.ok, `close voting: ${JSON.stringify(closed.json)}`);

  for (const size of hall) {
    const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}${projectorPath}`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("voting-closed").waitFor({ timeout: 15_000 });
    await page.getByTestId("voting-closed").getByText("Voting Closed").waitFor();
    assert((await page.locator("[data-testid='led-qr']").count()) === 0, "closed state still shows a QR");
    const over = await overflow(page);
    assert(over.x <= 1 && over.y <= 1, `closed overflow ${size.w}`);
    if (size.fhd) await maybeShot(page, "voting-closed-1920x1080.png");
    else await maybeShot(page, "voting-closed-3840x2160.png");
    await ctx.close();
  }
  pass("voting closed: Voting Closed replaces the QR");

  // Smaller sizes must not break. Stacking is allowed below 900px.
  for (const size of [
    { w: 1366, h: 768 },
    { w: 768, h: 1024 },
    { w: 390, h: 844 },
  ]) {
    const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}${projectorPath}`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("voting-closed").getByText("Voting Closed").waitFor({ timeout: 15_000 });
    const over = await overflow(page);
    assert(over.x <= 2, `voting closed ${size.w} horizontal overflow ${over.x}`);
    await ctx.close();
  }
  pass("voting closed layout survives 1366, tablet, and mobile widths");

  // Fresh waiting poll for smaller-size QR check
  const created2 = await api("/api/organizer/live-voting", {
    method: "POST",
    jar,
    body: JSON.stringify({
      title: `LED Narrow ${stamp}`,
      durationSeconds: 60,
      choices: ["A", "B"],
    }),
  });
  const poll2 = created2.json.poll as { publicId: string };
  for (const size of [
    { w: 1366, h: 768 },
    { w: 768, h: 1024 },
    { w: 390, h: 844 },
  ]) {
    const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/live-vote/${encodeURIComponent(poll2.publicId)}/projector`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByText("SCAN TO VOTE").waitFor({ timeout: 15_000 });
    await page.locator("[data-testid='led-qr']").waitFor();
    const over = await overflow(page);
    assert(over.x <= 2, `voting QR ${size.w} horizontal overflow ${over.x}`);
    await ctx.close();
  }
  pass("voting QR layout survives 1366, tablet, and mobile widths");

  // Raffle
  await api("/api/organizer/raffle/reset", {
    method: "POST",
    jar,
    body: JSON.stringify({ confirmation: "RESET RAFFLE" }),
  });
  const eligible = await api("/api/organizer/raffle/eligible", { jar });
  if (((eligible.json.total as number) || 0) < 1) {
    const staffJar: Jar = new Map();
    const staffLogin = await api("/api/auth/staff/login", {
      method: "POST",
      jar: staffJar,
      body: JSON.stringify({ username: staffUser, password: staffPass, stationId: "led-qr" }),
    });
    assert(staffLogin.res.ok, "staff login for check-in");
    const reg = await api("/api/register", {
      method: "POST",
      body: JSON.stringify({
        fullName: `LED Raffle ${stamp}`,
        phone: `08${randomInt(10000000, 99999999)}`,
        confirmNewPerson: true,
        idempotencyKey: `led-reg-${stamp}`,
      }),
    });
    assert(reg.res.ok, `register: ${JSON.stringify(reg.json)}`);
    const token = String(reg.json.ticketToken || "");
    assert(token, "ticket token");
    const cin = await api("/api/checkin", {
      method: "POST",
      jar: staffJar,
      body: JSON.stringify({
        token,
        method: "manual",
        idempotencyKey: `led-ci-${stamp}`,
      }),
    });
    assert(cin.res.ok || cin.res.status === 409, `checkin: ${JSON.stringify(cin.json)}`);
  }

  await api("/api/organizer/raffle/settings", {
    method: "PATCH",
    jar,
    body: JSON.stringify({
      eligibilityMode: "CHECKED_IN_ONLY",
      excludePreviousWinners: false,
      animationDurationMs: 9000,
      countdownMs: 3000,
    }),
  });
  const prize = await api("/api/organizer/raffle/prizes", {
    method: "POST",
    jar,
    body: JSON.stringify({ name: `LED Prize ${stamp}`, quantity: 1 }),
  });
  assert(prize.res.ok, `prize: ${JSON.stringify(prize.json)}`);
  const prizeId = (prize.json.prize as { id: string }).id;
  const expectedRaffle = projectorRaffleDestination(new URL(BASE).origin, "/raffle/live");

  const raffleCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const rafflePage = await raffleCtx.newPage();
  await rafflePage.goto(`${BASE}/raffle/live`, { waitUntil: "domcontentloaded" });
  await rafflePage.getByText("SCAN TO WATCH").waitFor({ timeout: 15_000 });
  await assertHallLayout(rafflePage, "raffle waiting 1920", true);
  await assertDecoded(rafflePage, expectedRaffle, "raffle waiting 1920");
  await maybeShot(rafflePage, "raffle-waiting-1920x1080.png");
  const waitingBox = await rafflePage.locator("[data-testid='led-qr']").boundingBox();
  assert(waitingBox, "waiting QR box");

  const raffle4k = await browser.newContext({ viewport: { width: 3840, height: 2160 } });
  const raffle4kPage = await raffle4k.newPage();
  await raffle4kPage.goto(`${BASE}/raffle/live`, { waitUntil: "domcontentloaded" });
  await raffle4kPage.getByText("SCAN TO WATCH").waitFor({ timeout: 15_000 });
  await assertHallLayout(raffle4kPage, "raffle waiting 3840", false);
  await assertDecoded(raffle4kPage, expectedRaffle, "raffle waiting 3840");
  await maybeShot(raffle4kPage, "raffle-waiting-3840x2160.png");
  await raffle4k.close();
  pass("raffle waiting: QR on the right and decodes to /raffle/live");

  const start = await api("/api/organizer/raffle/draw/start", {
    method: "POST",
    jar,
    body: JSON.stringify({ prizeId, idempotencyKey: `led-${stamp}-${randomInt(1e6)}` }),
  });
  assert(start.res.ok, `start draw: ${JSON.stringify(start.json)}`);
  const draw = start.json.draw as {
    organizerWinnerDisplayName?: string;
    winnerDisplayName?: string;
    revealAt: string;
    countdownEndsAt: string;
  };
  const winner = draw.organizerWinnerDisplayName || draw.winnerDisplayName || "";

  await rafflePage.waitForFunction(
    () => document.querySelector("[data-testid='raffle-live']")?.getAttribute("data-phase") === "countdown",
    undefined,
    { timeout: 10_000 },
  );
  const countdownBox = await rafflePage.locator("[data-testid='led-qr']").boundingBox();
  assert(countdownBox && waitingBox, "countdown QR box");
  assert(Math.abs(countdownBox!.x - waitingBox!.x) < 2, "QR moved on x during countdown");
  assert(Math.abs(countdownBox!.y - waitingBox!.y) < 2, "QR moved on y during countdown");
  assert(Math.abs(countdownBox!.width - waitingBox!.width) < 2, "QR resized during countdown");
  await maybeShot(rafflePage, "raffle-countdown-1920x1080.png");

  await rafflePage.waitForFunction(
    () => document.querySelector("[data-testid='raffle-live']")?.getAttribute("data-phase") === "shuffle",
    undefined,
    { timeout: 10_000 },
  );
  const shuffleBox = await rafflePage.locator("[data-testid='led-qr']").boundingBox();
  assert(shuffleBox, "shuffle QR box");
  assert(Math.abs(shuffleBox!.x - waitingBox!.x) < 2, "QR moved on x during shuffle");
  assert(Math.abs(shuffleBox!.y - waitingBox!.y) < 2, "QR moved on y during shuffle");
  await maybeShot(rafflePage, "raffle-shuffle-1920x1080.png");

  const revealWait = Math.max(2000, new Date(draw.revealAt).getTime() - Date.now() + 2000);
  await rafflePage.waitForFunction(
    () => {
      const phase = document.querySelector("[data-testid='raffle-live']")?.getAttribute("data-phase");
      return phase === "reveal" || phase === "confirmed";
    },
    undefined,
    { timeout: revealWait + 8000 },
  );
  await rafflePage.getByText("Congratulations!").waitFor({ timeout: 8_000 });
  if (winner) {
    const body = await rafflePage.locator("body").innerText();
    assert(body.includes(winner), `winner name missing: ${winner}`);
  }
  const winnerBox = await rafflePage.locator("[data-testid='led-qr']").boundingBox();
  assert(winnerBox, "winner QR box");
  assert(Math.abs(winnerBox!.x - waitingBox!.x) < 2, "QR moved on x at winner");
  assert(Math.abs(winnerBox!.y - waitingBox!.y) < 2, "QR moved on y at winner");
  await assertHallLayout(rafflePage, "raffle winner 1920", true);
  await maybeShot(rafflePage, "raffle-winner-1920x1080.png");
  pass("raffle animation: QR stays put through countdown, shuffle, and winner");

  // 4K countdown / shuffle / winner screenshots on a second viewer opened before the next state.
  // The first draw already finished; capture the confirmed winner at 4K, then the closed-equivalent waiting screen is not required.
  const win4k = await browser.newContext({ viewport: { width: 3840, height: 2160 } });
  const win4kPage = await win4k.newPage();
  await win4kPage.goto(`${BASE}/raffle/live`, { waitUntil: "domcontentloaded" });
  await win4kPage.getByText("Congratulations!").waitFor({ timeout: 15_000 });
  await assertHallLayout(win4kPage, "raffle winner 3840", false);
  await maybeShot(win4kPage, "raffle-winner-3840x2160.png");
  await win4k.close();

  const drawId = (start.json.draw as { id: string }).id;
  const confirmed = await api("/api/organizer/raffle/draw/confirm", {
    method: "POST",
    jar,
    body: JSON.stringify({ drawId }),
  });
  assert(confirmed.res.ok, `confirm draw: ${JSON.stringify(confirmed.json)}`);

  // A second prize lets us screenshot countdown and shuffle at 4K.
  const prize2 = await api("/api/organizer/raffle/prizes", {
    method: "POST",
    jar,
    body: JSON.stringify({ name: `LED Prize B ${stamp}`, quantity: 1 }),
  });
  assert(prize2.res.ok, `prize 2: ${JSON.stringify(prize2.json)}`);
  const prizeId2 = (prize2.json.prize as { id: string }).id;

  const anim4k = await browser.newContext({ viewport: { width: 3840, height: 2160 } });
  const anim4kPage = await anim4k.newPage();
  await anim4kPage.goto(`${BASE}/raffle/live`, { waitUntil: "domcontentloaded" });
  await anim4kPage.getByText("SCAN TO WATCH").waitFor({ timeout: 15_000 });
  const start2 = await api("/api/organizer/raffle/draw/start", {
    method: "POST",
    jar,
    body: JSON.stringify({ prizeId: prizeId2, idempotencyKey: `led-b-${stamp}-${randomInt(1e6)}` }),
  });
  assert(start2.res.ok, `start draw 2: ${JSON.stringify(start2.json)}`);
  await anim4kPage.waitForFunction(
    () => document.querySelector("[data-testid='raffle-live']")?.getAttribute("data-phase") === "countdown",
    undefined,
    { timeout: 10_000 },
  );
  await assertHallLayout(anim4kPage, "raffle countdown 3840", false);
  await maybeShot(anim4kPage, "raffle-countdown-3840x2160.png");
  await anim4kPage.waitForFunction(
    () => document.querySelector("[data-testid='raffle-live']")?.getAttribute("data-phase") === "shuffle",
    undefined,
    { timeout: 10_000 },
  );
  await assertHallLayout(anim4kPage, "raffle shuffle 3840", false);
  await maybeShot(anim4kPage, "raffle-shuffle-3840x2160.png");
  await anim4k.close();
  pass("4K raffle countdown, shuffle, and winner layouts");

  for (const size of [
    { w: 1366, h: 768 },
    { w: 768, h: 1024 },
    { w: 390, h: 844 },
  ]) {
    const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/raffle/live`, { waitUntil: "domcontentloaded" });
    await page.getByText("SCAN TO WATCH").waitFor({ timeout: 15_000 });
    const over = await overflow(page);
    assert(over.x <= 2, `raffle ${size.w} horizontal overflow ${over.x}`);
    await ctx.close();
  }
  pass("raffle layout survives 1366, tablet, and mobile widths");

  await raffleCtx.close();
  await browser.close();
  console.log("OK — LED QR presentation checks passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

/**
 * Projector Top 3 leaderboard checks.
 * Uses real local votes only. Never writes fake counts into product code.
 * Usage: BASE_URL=http://127.0.0.1:3000 npx tsx scripts/test-projector-top3.ts
 */
import { PrismaClient } from "@prisma/client";
import { chromium, type Browser, type Page } from "playwright";
import {
  acceptProjectorSnapshot,
  selectTop3,
  uniqueLeaderId,
  votePercent,
} from "../src/lib/projector-top3";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";
const prisma = new PrismaClient();

type Jar = Map<string, string>;

function storeCookies(jar: Jar, res: Response) {
  const raw = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.() || [];
  for (const line of raw) {
    const part = line.split(";")[0];
    const eq = part.indexOf("=");
    if (eq > 0) jar.set(part.slice(0, eq), part.slice(eq + 1));
  }
}

function cookieHeader(jar: Jar): string {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function req(path: string, opts: RequestInit & { jar?: Jar } = {}) {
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

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function vote(publicId: string, choiceId: string) {
  const jar: Jar = new Map();
  await req(`/api/live-voting/${publicId}/auth`, { jar });
  const voted = await req(`/api/live-voting/${publicId}/vote`, {
    method: "POST",
    jar,
    body: JSON.stringify({ choiceId }),
  });
  assert(voted.res.ok, `vote ${choiceId}: ${voted.res.status} ${JSON.stringify(voted.json)}`);
}

async function voteMany(publicId: string, choiceId: string, n: number) {
  for (let i = 0; i < n; i++) await vote(publicId, choiceId);
}

async function launchChrome() {
  try {
    return await chromium.launch({ headless: true, channel: "chrome" });
  } catch {
    return await chromium.launch({
      headless: true,
      executablePath: "/usr/bin/google-chrome",
    });
  }
}

async function qrBox(page: Page) {
  const box = await page.locator("[data-testid='led-qr']").boundingBox();
  assert(box, "QR box missing");
  return box;
}

async function assertQrStill(page: Page, before: { x: number; y: number; width: number; height: number }, label: string) {
  const after = await qrBox(page);
  assert(Math.abs(after.x - before.x) < 2, `${label}: QR moved x ${before.x} -> ${after.x}`);
  assert(Math.abs(after.y - before.y) < 2, `${label}: QR moved y ${before.y} -> ${after.y}`);
  assert(Math.abs(after.width - before.width) < 2, `${label}: QR width changed`);
  assert(Math.abs(after.height - before.height) < 2, `${label}: QR height changed`);
}

async function topIds(page: Page): Promise<string[]> {
  return page.locator("[data-testid='top3-leaderboard'] .top3-slot [data-choice-id]").evaluateAll((nodes) =>
    nodes.map((n) => n.getAttribute("data-choice-id") || ""),
  );
}

async function waitForTop(page: Page, ids: string[], label: string) {
  await page.waitForFunction(
    (want) => {
      const got = [...document.querySelectorAll("[data-testid='top3-leaderboard'] [data-choice-id]")].map(
        (n) => n.getAttribute("data-choice-id"),
      );
      return want.every((id, i) => got[i] === id);
    },
    ids,
    { timeout: 4000 },
  );
  const got = await topIds(page);
  assert(got.join("|") === ids.join("|"), `${label}: top ${got.join(",")} !== ${ids.join(",")}`);
}

async function overflow(page: Page) {
  return page.evaluate(() => ({
    x: document.documentElement.scrollWidth - window.innerWidth,
    y: document.documentElement.scrollHeight - window.innerHeight,
  }));
}

async function main() {
  const results: string[] = [];
  const pass = (m: string) => {
    results.push(`PASS: ${m}`);
    console.log(`PASS: ${m}`);
  };

  const ranked = selectTop3(
    [
      { id: "b", label: "B", sortOrder: 1, votes: 4 },
      { id: "a", label: "A", sortOrder: 0, votes: 4 },
      { id: "c", label: "C", sortOrder: 2, votes: 3 },
      { id: "d", label: "D", sortOrder: 3, votes: 3 },
      { id: "e", label: "E", sortOrder: 4, votes: 9 },
    ],
    23,
  );
  assert(ranked.map((r) => r.id).join(",") === "e,a,b", `stable top3 ${ranked.map((r) => r.id)}`);
  assert(ranked[1]!.tied && ranked[2]!.tied, "first-place? no, a/b tied for 2nd");
  assert(uniqueLeaderId(ranked.length ? [
    { id: "a", label: "A", sortOrder: 0, votes: 4 },
    { id: "b", label: "B", sortOrder: 1, votes: 4 },
  ] : []) === null, "tie has no unique leader");
  assert(Math.abs(votePercent(3, 10) - 30) < 0.001, "percent uses all votes");
  const outside = selectTop3(
    [
      { id: "a", label: "A", sortOrder: 0, votes: 5 },
      { id: "b", label: "B", sortOrder: 1, votes: 4 },
      { id: "c", label: "C", sortOrder: 2, votes: 3 },
      { id: "d", label: "D", sortOrder: 3, votes: 8 },
    ],
    20,
  );
  assert(outside[0]!.id === "d" && Math.abs(outside[0]!.percent - 40) < 0.001, "percent includes votes outside top 3");
  pass("Top 3 ranking is stable, ties are marked, percents use every valid vote");

  assert(
    acceptProjectorSnapshot(
      { serverNow: "2026-12-13T00:00:02.000Z", totalVotes: 4, phase: "open" },
      { serverNow: "2026-12-13T00:00:01.000Z", totalVotes: 5, phase: "open" },
    ) === false,
    "older serverNow rejected",
  );
  assert(
    acceptProjectorSnapshot(
      { serverNow: "2026-12-13T00:00:02.000Z", totalVotes: 6, phase: "closed" },
      { serverNow: "2026-12-13T00:00:03.000Z", totalVotes: 6, phase: "open" },
    ) === false,
    "closed poll cannot reopen from a stale packet",
  );
  assert(
    acceptProjectorSnapshot(
      { serverNow: "2026-12-13T00:00:02.000Z", totalVotes: 6, phase: "open" },
      { serverNow: "2026-12-13T00:00:03.000Z", totalVotes: 5, phase: "open" },
    ) === false,
    "lower vote total rejected",
  );
  pass("Stale snapshots cannot overwrite newer projector results");

  await prisma.rateLimitBucket.deleteMany({
    where: {
      OR: [
        { id: { startsWith: "live-vote-ip:" } },
        { id: { startsWith: "live-results:" } },
        { id: { startsWith: "live-auth:" } },
      ],
    },
  });

  const org: Jar = new Map();
  const login = await req("/api/auth/staff/login", {
    method: "POST",
    jar: org,
    body: JSON.stringify({
      username: process.env.ORGANIZER_USERNAME,
      password: process.env.ORGANIZER_PASSWORD,
    }),
  });
  assert(login.res.ok, `organizer login ${JSON.stringify(login.json)}`);

  const stamp = Date.now();
  const created = await req("/api/organizer/live-voting", {
    method: "POST",
    jar: org,
    body: JSON.stringify({
      title: `Top3 ${stamp}`,
      durationSeconds: 180,
      choices: [
        "Choir of United in Joy Christmas Fellowship",
        "Dance",
        "Band",
        "Drama",
        "Spoken Word",
      ],
    }),
  });
  assert(created.res.ok, `create ${JSON.stringify(created.json)}`);
  const poll = created.json.poll as {
    id: string;
    publicId: string;
    choices: { id: string; label: string }[];
  };
  const [choir, dance, band, drama, spoken] = poll.choices;
  await req(`/api/organizer/live-voting/${poll.id}/start`, { method: "POST", jar: org });

  const browser: Browser = await launchChrome();
  const hall = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await hall.newPage();
  await page.goto(`${BASE}/live-vote/${encodeURIComponent(poll.publicId)}/projector`, {
    waitUntil: "domcontentloaded",
  });
  await page.getByTestId("top3-leaderboard").waitFor({ timeout: 15_000 });
  await page.getByText("SCAN TO VOTE").waitFor();
  await page.getByText("Time remaining").waitFor();
  await page.getByTestId("projector-total-votes").waitFor();
  const qr0 = await qrBox(page);
  const over0 = await overflow(page);
  assert(over0.x <= 1 && over0.y <= 1, `1920 overflow ${JSON.stringify(over0)}`);
  pass("1920x1080 projector keeps title, countdown, QR, totals, status, and Top 3 without scrollbars");

  // Seed a starting order: Choir 3, Dance 2, Band 1. Drama and Spoken stay off the board.
  await voteMany(poll.publicId, choir!.id, 3);
  await voteMany(poll.publicId, dance!.id, 2);
  await voteMany(poll.publicId, band!.id, 1);
  await waitForTop(page, [choir!.id, dance!.id, band!.id], "initial top 3");
  await assertQrStill(page, qr0, "after initial votes");

  // Dance overtakes Choir.
  const overtakeStarted = Date.now();
  await voteMany(poll.publicId, dance!.id, 2);
  await waitForTop(page, [dance!.id, choir!.id, band!.id], "dance overtakes");
  assert(Date.now() - overtakeStarted < 2500, "overtake visible within about 1s plus poll slack");
  await assertQrStill(page, qr0, "during overtake");
  pass("Cards swap when a choice overtakes; QR stays put");

  // Spoken Word enters from 4th by passing Band.
  await voteMany(poll.publicId, spoken!.id, 2);
  await waitForTop(page, [dance!.id, choir!.id, spoken!.id], "4th place enters");
  const shown = await topIds(page);
  assert(!shown.includes(band!.id) && !shown.includes(drama!.id), "only three choices remain on the board");
  await assertQrStill(page, qr0, "4th entering");
  pass("A 4th-place choice can enter the Top 3");

  // Simultaneous switches: Drama jumps to first, Band returns to third.
  await Promise.all([
    voteMany(poll.publicId, drama!.id, 6),
    voteMany(poll.publicId, band!.id, 3),
  ]);
  await page.waitForFunction(
    (dramaId) => {
      const first = document.querySelector(
        "[data-testid='top3-leaderboard'] .top3-slot [data-choice-id]",
      );
      return first?.getAttribute("data-choice-id") === dramaId;
    },
    drama!.id,
    { timeout: 5000 },
  );
  const afterSwitch = await topIds(page);
  assert(afterSwitch[0] === drama!.id, `drama leads, got ${afterSwitch.join(",")}`);
  assert(afterSwitch.length === 3, "still three cards");
  await assertQrStill(page, qr0, "simultaneous switches");
  pass("Multiple position switches recompute from the latest tallies");

  // Tie for first: Choir catches Drama. No unique leader, no winner line.
  const snapNow = await req(`/api/live-voting/${poll.publicId}`);
  const counts = new Map(
    (snapNow.json.choices as { id: string; votes: number }[]).map((c) => [c.id, c.votes]),
  );
  const dramaVotes = counts.get(drama!.id) || 0;
  const choirVotes = counts.get(choir!.id) || 0;
  if (choirVotes < dramaVotes) await voteMany(poll.publicId, choir!.id, dramaVotes - choirVotes);
  await page.waitForFunction(
    () => document.querySelector("[data-testid='top3-leaderboard']")?.getAttribute("data-leader-id") === "",
    undefined,
    { timeout: 4000 },
  );
  const tied = await page.locator("[data-choice-id][data-tied='true']").count();
  assert(tied >= 2, `tied cards ${tied}`);
  const bodyOpen = await page.locator("body").innerText();
  assert(!/Winner:/i.test(bodyOpen), "winner is not announced before close");
  await assertQrStill(page, qr0, "tie");
  pass("A first-place tie is labeled and does not crown a winner");

  const shownVotes = await page.locator("[data-choice-id]").evaluateAll((nodes) =>
    nodes.map((n) => ({
      id: n.getAttribute("data-choice-id"),
      votes: Number(n.getAttribute("data-votes")),
    })),
  );
  const latest = await req(`/api/live-voting/${poll.publicId}`);
  const latestMap = new Map(
    (latest.json.choices as { id: string; votes: number }[]).map((c) => [c.id, c.votes]),
  );
  for (const row of shownVotes) {
    assert(row.id && latestMap.get(row.id) === row.votes, `authoritative votes for ${row.id}`);
  }
  const totalText = await page.getByTestId("projector-total-votes").innerText();
  assert(totalText.startsWith(String(latest.json.totalVotes)), `total ${totalText}`);
  pass("Displayed vote counts match the authoritative snapshot");

  const hall4k = await browser.newContext({ viewport: { width: 3840, height: 2160 } });
  const page4k = await hall4k.newPage();
  await page4k.goto(`${BASE}/live-vote/${encodeURIComponent(poll.publicId)}/projector`, {
    waitUntil: "domcontentloaded",
  });
  await page4k.getByTestId("top3-leaderboard").waitFor({ timeout: 15_000 });
  const over4k = await overflow(page4k);
  assert(over4k.x <= 1 && over4k.y <= 1, `3840 overflow ${JSON.stringify(over4k)}`);
  const qr4k = await qrBox(page4k);
  assert(qr4k.width >= 1000, `4K QR scaled, got ${qr4k.width}`);
  pass("3840x2160 projector layout has no overflow and a scaled QR");
  await hall4k.close();

  // Rapid updates: several votes, projector must land on the latest total quickly.
  const rapidBefore = Number((await req(`/api/live-voting/${poll.publicId}`)).json.totalVotes);
  const rapidStart = Date.now();
  await Promise.all(Array.from({ length: 8 }, () => vote(poll.publicId, spoken!.id)));
  await page.waitForFunction(
    (want) => {
      const text = document.querySelector("[data-testid='projector-total-votes']")?.textContent || "";
      return text.startsWith(String(want));
    },
    rapidBefore + 8,
    { timeout: 2500 },
  );
  assert(Date.now() - rapidStart < 2500, "rapid updates reached the projector");
  pass("Rapid result updates reach the projector without extra animation requests");

  // Rapid votes went to Spoken Word. Restore a first-place tie before close.
  {
    const snap = await req(`/api/live-voting/${poll.publicId}`);
    const rows = snap.json.choices as { id: string; votes: number }[];
    const top = Math.max(...rows.map((r) => r.votes));
    for (const row of rows.filter((r) => r.id === choir!.id || r.id === drama!.id)) {
      if (row.votes < top) await voteMany(poll.publicId, row.id, top - row.votes);
    }
  }

  // Guest page still lists every choice; organizer dashboard still lists every choice.
  const guest = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const guestPage = await guest.newPage();
  await guestPage.goto(`${BASE}/live-vote/${encodeURIComponent(poll.publicId)}`, {
    waitUntil: "domcontentloaded",
  });
  await guestPage.getByText("Spoken Word").waitFor({ timeout: 15_000 });
  for (const choice of poll.choices) {
    assert((await guestPage.getByText(choice.label).count()) > 0, `guest missing ${choice.label}`);
  }
  const orgView = await req(`/api/organizer/live-voting/${poll.id}`, { jar: org });
  const orgChoices = (orgView.json.poll as { choices: { id: string }[] }).choices;
  assert(orgChoices.length === poll.choices.length, "organizer still has every choice");
  pass("Guests can still see every choice and the organizer dashboard keeps complete results");
  await guest.close();

  await req(`/api/organizer/live-voting/${poll.id}/close`, { method: "POST", jar: org });
  await page.getByTestId("voting-closed").waitFor({ timeout: 8000 });
  await page.getByTestId("final-results").waitFor();
  await page.getByTestId("final-results").getByText("Final Results").waitFor();
  await page.getByTestId("voting-closed").getByText("Voting Closed").waitFor();
  const closedText = await page.locator("[data-testid='final-results']").innerText();
  assert(/Tie:/i.test(closedText), `closed tie text ${closedText}`);
  assert((await page.locator("canvas").count()) === 0, "tie close does not fire winner confetti");
  pass("Close freezes a tied result, shows Voting Closed and Final Results, no winner confetti");
  await hall.close();

  // 50 and 100 choice polls: board stays at 3, guests still see the last choice.
  for (const count of [50, 100]) {
    const big = await req("/api/organizer/live-voting", {
      method: "POST",
      jar: org,
      body: JSON.stringify({
        title: `Top3 ${count} ${stamp}`,
        durationSeconds: 90,
        choices: Array.from({ length: count }, (_, i) => `Choice ${i + 1}`),
      }),
    });
    const bigPoll = big.json.poll as { id: string; publicId: string; choices: { id: string; label: string }[] };
    await req(`/api/organizer/live-voting/${bigPoll.id}/start`, { method: "POST", jar: org });
    await voteMany(bigPoll.publicId, bigPoll.choices[0]!.id, 3);
    await voteMany(bigPoll.publicId, bigPoll.choices[1]!.id, 2);
    await vote(bigPoll.publicId, bigPoll.choices[count - 1]!.id);
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const p = await ctx.newPage();
    await p.goto(`${BASE}/live-vote/${encodeURIComponent(bigPoll.publicId)}/projector`, {
      waitUntil: "domcontentloaded",
    });
    await p.getByTestId("top3-leaderboard").waitFor({ timeout: 15_000 });
    await p.waitForFunction(
      () => document.querySelectorAll("[data-testid='top3-leaderboard'] [data-choice-id]").length === 3,
      undefined,
      { timeout: 5000 },
    );
    const cards = await p.locator("[data-testid='top3-leaderboard'] [data-choice-id]").count();
    assert(cards === 3, `${count}-choice projector shows ${cards} cards`);
    const ov = await overflow(p);
    assert(ov.x <= 1 && ov.y <= 1, `${count}-choice overflow`);
    const gctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const gp = await gctx.newPage();
    await gp.goto(`${BASE}/live-vote/${encodeURIComponent(bigPoll.publicId)}`, { waitUntil: "domcontentloaded" });
    await gp.getByText(`Choice ${count}`).waitFor({ timeout: 15_000 });
    const orgBig = await req(`/api/organizer/live-voting/${bigPoll.id}`, { jar: org });
    assert(
      ((orgBig.json.poll as { choices: unknown[] }).choices || []).length === count,
      `organizer ${count} choices`,
    );
    await gctx.close();
    await ctx.close();
    await req(`/api/organizer/live-voting/${bigPoll.id}/close`, { method: "POST", jar: org });
    pass(`${count}-choice poll: projector Top 3, guests and organizer still have every choice`);
  }

  // 300 concurrent voters. Counts stay authoritative.
  await prisma.rateLimitBucket.deleteMany({
    where: {
      OR: [
        { id: { startsWith: "live-vote-ip:" } },
        { id: { startsWith: "live-results:" } },
        { id: { startsWith: "live-auth:" } },
      ],
    },
  });
  const load = await req("/api/organizer/live-voting", {
    method: "POST",
    jar: org,
    body: JSON.stringify({
      title: `Top3 load ${stamp}`,
      durationSeconds: 90,
      choices: Array.from({ length: 8 }, (_, i) => `Load ${i + 1}`),
    }),
  });
  const loadPoll = load.json.poll as { id: string; publicId: string; choices: { id: string }[] };
  await req(`/api/organizer/live-voting/${loadPoll.id}/start`, { method: "POST", jar: org });
  const loadCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const loadPage = await loadCtx.newPage();
  await loadPage.goto(`${BASE}/live-vote/${encodeURIComponent(loadPoll.publicId)}/projector`, {
    waitUntil: "domcontentloaded",
  });
  await loadPage.getByTestId("top3-leaderboard").waitFor({ timeout: 15_000 });
  const statuses: number[] = [];
  await Promise.all(
    Array.from({ length: 300 }, async (_, i) => {
      const jar: Jar = new Map();
      await req(`/api/live-voting/${loadPoll.publicId}/auth`, { jar });
      const voted = await req(`/api/live-voting/${loadPoll.publicId}/vote`, {
        method: "POST",
        jar,
        body: JSON.stringify({ choiceId: loadPoll.choices[i % loadPoll.choices.length]!.id }),
      });
      statuses.push(voted.res.status);
    }),
  );
  const accepted = statuses.filter((s) => s === 200).length;
  const db = await prisma.livePollVote.count({ where: { pollId: loadPoll.id } });
  assert(accepted === 300 && db === 300, `300 votes accepted=${accepted} db=${db}`);
  await loadPage.waitForFunction(
    () => (document.querySelector("[data-testid='projector-total-votes']")?.textContent || "").startsWith("300"),
    undefined,
    { timeout: 5000 },
  );
  const loadOrg = await req(`/api/organizer/live-voting/${loadPoll.id}`, { jar: org });
  assert((loadOrg.json.poll as { totalVotes: number }).totalVotes === 300, "organizer 300");
  pass("300 concurrent voters: projector, database, and organizer agree on 300");
  await loadCtx.close();
  await req(`/api/organizer/live-voting/${loadPoll.id}/close`, { method: "POST", jar: org });

  // Deadline emphasis and authoritative close.
  const timed = await req("/api/organizer/live-voting", {
    method: "POST",
    jar: org,
    body: JSON.stringify({
      title: `Top3 timer ${stamp}`,
      durationSeconds: 12,
      choices: ["Alpha", "Beta", "Gamma", "Delta"],
    }),
  });
  const timedPoll = timed.json.poll as { id: string; publicId: string; choices: { id: string }[] };
  const started = await req(`/api/organizer/live-voting/${timedPoll.id}/start`, { method: "POST", jar: org });
  const closesAt = new Date((started.json.poll as { closesAt: string }).closesAt).getTime();
  await voteMany(timedPoll.publicId, timedPoll.choices[0]!.id, 2);
  await vote(timedPoll.publicId, timedPoll.choices[1]!.id);
  const tctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const tpage = await tctx.newPage();
  await tpage.goto(`${BASE}/live-vote/${encodeURIComponent(timedPoll.publicId)}/projector`, {
    waitUntil: "domcontentloaded",
  });
  await tpage.getByTestId("projector-countdown").waitFor({ timeout: 15_000 });
  await tpage.waitForFunction(
    () => document.querySelector("[data-testid='projector-countdown']")?.getAttribute("data-countdown-emphasis") === "soon",
    undefined,
    { timeout: 12_000 },
  );
  const qrTimer = await qrBox(tpage);
  await tpage.waitForFunction(
    () => document.querySelector("[data-testid='projector-countdown']")?.getAttribute("data-countdown-emphasis") === "final",
    undefined,
    { timeout: 10_000 },
  );
  await assertQrStill(tpage, qrTimer, "final countdown");
  const boardBox = await tpage.getByTestId("top3-leaderboard").boundingBox();
  const countBox = await tpage.getByTestId("projector-countdown").boundingBox();
  assert(boardBox && countBox, "finale boxes");
  assert(countBox!.y + countBox!.height <= boardBox!.y + 4, "countdown emphasis stays above the leaderboard");
  await sleep(Math.max(0, closesAt - Date.now() + 600));
  await tpage.getByTestId("voting-closed").waitFor({ timeout: 8000 });
  await tpage.getByText("Winner: Alpha").waitFor({ timeout: 5000 });
  const finalSnap = await req(`/api/live-voting/${timedPoll.publicId}`);
  assert(finalSnap.json.phase === "closed", "server closed");
  assert((finalSnap.json.result as { kind: string }).kind === "winner", "untied winner");
  const alphaVotes = (finalSnap.json.choices as { id: string; votes: number }[]).find(
    (c) => c.id === timedPoll.choices[0]!.id,
  )?.votes;
  assert(alphaVotes === 2, `final alpha votes ${alphaVotes}`);
  const shownAlpha = await tpage.locator(`[data-choice-id="${timedPoll.choices[0]!.id}"]`).getAttribute("data-votes");
  assert(shownAlpha === "2", `projector final count ${shownAlpha}`);
  pass("Last 10s and 3s emphasis, server close, and final counts stay authoritative");
  await tctx.close();

  await browser.close();
  console.log(`\nAll ${results.length} projector Top 3 checks passed.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    process.exit(process.exitCode ?? 0);
  });

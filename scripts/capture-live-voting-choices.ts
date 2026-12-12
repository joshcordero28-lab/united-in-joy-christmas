/**
 * Capture Live Voting screenshots for large choice lists and Delete Poll.
 * Usage: BASE_URL=http://127.0.0.1:3000 OUT_DIR=/path npx tsx scripts/capture-live-voting-choices.ts
 */
import { mkdirSync } from "fs";
import { join } from "path";
import { chromium, devices } from "playwright";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";
const OUT =
  process.env.OUT_DIR ||
  "/cursor/stores/bc-b21247dd-712c-46d7-bdd0-dbb00166008f/media/live-voting";

mkdirSync(OUT, { recursive: true });

async function apiLogin() {
  const res = await fetch(`${BASE}/api/auth/staff/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      username: process.env.ORGANIZER_USERNAME,
      password: process.env.ORGANIZER_PASSWORD,
    }),
  });
  if (!res.ok) throw new Error(`Organizer login failed: ${res.status}`);
  const cookies = res.headers.getSetCookie?.() || [];
  return cookies.map((line) => {
    const part = line.split(";")[0];
    const eq = part.indexOf("=");
    return { name: part.slice(0, eq), value: part.slice(eq + 1) };
  });
}

async function main() {
  const cookies = await apiLogin();
  const stamp = Date.now();
  const labels = Array.from({ length: 56 }, (_, i) => `Nominee ${i + 1}`);
  const created = await fetch(`${BASE}/api/organizer/live-voting`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; "),
    },
    body: JSON.stringify({
      title: `Awards Shortlist ${stamp}`,
      durationSeconds: 180,
      choices: labels,
    }),
  });
  const createdJson = (await created.json()) as {
    poll: { id: string; publicId: string; title: string };
  };
  if (!created.ok) throw new Error(`Create poll failed: ${JSON.stringify(createdJson)}`);
  const poll = createdJson.poll;

  const browser = await chromium.launch({ headless: true });

  // Organizer with 50+ choices
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
    await ctx.addCookies(
      cookies.map((c) => ({ ...c, domain: "127.0.0.1", path: "/" })),
    );
    const page = await ctx.newPage();
    await page.goto(`${BASE}/organizer`, { waitUntil: "networkidle" });
    await page.locator("#guide-live-voting").scrollIntoViewIfNeeded();
    await page.getByRole("button", { name: poll.title }).click();
    await page.getByTestId("add-choice").waitFor({ timeout: 15_000 });
    await page.getByTestId("choice-editor-list").waitFor();
    await page.screenshot({
      path: join(OUT, "organizer-50-choices-desktop.png"),
      fullPage: false,
    });

    await page.getByTestId("delete-poll").click();
    await page.getByTestId("delete-poll-dialog").waitFor();
    await page.screenshot({
      path: join(OUT, "delete-poll-dialog.png"),
      fullPage: false,
    });
    await page.getByRole("button", { name: "Cancel" }).click();
    await ctx.close();
  }

  // Start voting for guest + projector shots
  const started = await fetch(`${BASE}/api/organizer/live-voting/${poll.id}/start`, {
    method: "POST",
    headers: { cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; ") },
  });
  if (!started.ok) throw new Error(`Start failed: ${await started.text()}`);

  // Guest mobile
  {
    const ctx = await browser.newContext({
      ...devices["iPhone 13"],
      viewport: { width: 390, height: 844 },
    });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/live-vote/${encodeURIComponent(poll.publicId)}`, {
      waitUntil: "networkidle",
    });
    await page.getByText("Submit Vote").waitFor({ timeout: 15_000 });
    await page.screenshot({
      path: join(OUT, "guest-mobile-many-choices.png"),
      fullPage: false,
    });
    await ctx.close();
  }

  // Projector 1920x1080 with QR
  {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await ctx.newPage();
    await page.goto(
      `${BASE}/live-vote/${encodeURIComponent(poll.publicId)}/projector`,
      { waitUntil: "networkidle" },
    );
    await page.getByText("SCAN TO VOTE").waitFor({ timeout: 15_000 });
    await page.waitForTimeout(800);
    await page.screenshot({
      path: join(OUT, "projector-many-choices-1920x1080.png"),
      fullPage: false,
    });
    await ctx.close();
  }

  await fetch(`${BASE}/api/organizer/live-voting/${poll.id}/close`, {
    method: "POST",
    headers: { cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; ") },
  });

  await browser.close();
  console.log(`Saved screenshots to ${OUT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

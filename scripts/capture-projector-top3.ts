/**
 * Capture projector Top 3 screenshots and a Chrome screen recording.
 * Votes are real local ballots from seed-projector-top3-demo.ts.
 *
 * MEDIA_DIR=... BASE_URL=http://127.0.0.1:3000 npx tsx scripts/capture-projector-top3.ts
 */
import { spawn } from "child_process";
import { mkdirSync } from "fs";
import { join } from "path";
import { chromium, type Browser, type Page } from "playwright";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";
const MEDIA = process.env.MEDIA_DIR || "/tmp/projector-top3-media";

async function launchChrome() {
  try {
    return await chromium.launch({ headless: true, channel: "chrome" });
  } catch {
    return await chromium.launch({ headless: true, executablePath: "/usr/bin/google-chrome" });
  }
}

function runSeed(): Promise<{ publicId: string; projector: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn("npx", ["tsx", "scripts/seed-projector-top3-demo.ts"], {
      cwd: process.cwd(),
      env: { ...process.env, BASE_URL: BASE, DEMO_WAIT_FOR_VIEWER: "1", DEMO_DURATION: "36" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += String(chunk);
      const line = out.split("\n").find((l) => l.includes("projector"));
      if (line) {
        try {
          resolve(JSON.parse(line) as { publicId: string; projector: string });
        } catch {
          // wait for a full JSON line
        }
      }
    });
    child.stderr.on("data", (chunk) => process.stderr.write(chunk));
    child.on("exit", (code) => {
      if (code && code !== 0) reject(new Error(`seed exited ${code}`));
    });
  });
}

async function shot(page: Page, name: string) {
  await page.screenshot({ path: join(MEDIA, name), fullPage: false });
}

async function recordHall(browser: Browser, projector: string, width: number, height: number, tag: string) {
  const context = await browser.newContext({
    viewport: { width, height },
    recordVideo: { dir: join(MEDIA, "video-tmp"), size: { width, height } },
  });
  const page = await context.newPage();
  await page.goto(projector, { waitUntil: "domcontentloaded" });
  await page.getByTestId("top3-leaderboard").waitFor({ timeout: 20_000 });
  await page.waitForTimeout(1800);
  await shot(page, `${tag}-open.png`);

  await page.waitForFunction(
    () => {
      const ids = [...document.querySelectorAll("[data-testid='top3-leaderboard'] [data-choice-id]")];
      return ids.length === 3;
    },
    undefined,
    { timeout: 20_000 },
  );
  await page.waitForTimeout(900);
  await shot(page, `${tag}-overtake.png`);

  await page.waitForFunction(
    () => [...document.querySelectorAll("[data-choice-id]")].some((n) => (n.textContent || "").includes("Spoken Word")),
    undefined,
    { timeout: 20_000 },
  );
  await page.waitForTimeout(700);
  await shot(page, `${tag}-fourth-enters.png`);

  await page.waitForFunction(
    () => document.querySelector("[data-testid='top3-leaderboard']")?.getAttribute("data-leader-id") === "",
    undefined,
    { timeout: 25_000 },
  );
  await page.waitForTimeout(600);
  await shot(page, `${tag}-tie.png`);

  await page.waitForFunction(
    () => document.querySelector("[data-testid='projector-countdown']")?.getAttribute("data-countdown-emphasis") === "soon",
    undefined,
    { timeout: 30_000 },
  );
  await shot(page, `${tag}-last-10.png`);

  await page.waitForFunction(
    () => document.querySelector("[data-testid='projector-countdown']")?.getAttribute("data-countdown-emphasis") === "final",
    undefined,
    { timeout: 15_000 },
  );
  await shot(page, `${tag}-last-3.png`);

  await page.getByTestId("voting-closed").waitFor({ timeout: 20_000 });
  await page.getByTestId("final-results").waitFor();
  await page.waitForTimeout(800);
  await shot(page, `${tag}-closed.png`);

  const video = page.video();
  await context.close();
  if (video) {
    const dest = join(MEDIA, `${tag}-demo.webm`);
    await video.saveAs(dest);
  }
}

async function main() {
  mkdirSync(MEDIA, { recursive: true });
  const browser = await launchChrome();
  const seeded = await runSeed();
  await recordHall(browser, seeded.projector, 1920, 1080, "projector-1920x1080");
  await browser.close();

  const browser4k = await launchChrome();
  const seeded4k = await runSeed();
  await recordHall(browser4k, seeded4k.projector, 3840, 2160, "projector-3840x2160");
  await browser4k.close();
  console.log(`Wrote media to ${MEDIA}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

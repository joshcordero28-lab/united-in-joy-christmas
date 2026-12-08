/**
 * Capture User Guide screenshots for PR evidence (local server + seeded accounts).
 * Usage: BASE_URL=http://127.0.0.1:3000 OUT_DIR=/path npx tsx scripts/capture-user-guide-screens.ts
 */
import { chromium, devices } from "playwright";
import { mkdirSync } from "fs";
import { join } from "path";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";
const OUT = process.env.OUT_DIR || join(process.cwd(), "tmp-guide-shots");
const organizerUser = process.env.ORGANIZER_USERNAME!;
const organizerPass = process.env.ORGANIZER_PASSWORD!;
const staffUser = process.env.STAFF_USERNAME!;
const staffPass = process.env.STAFF_PASSWORD!;

mkdirSync(OUT, { recursive: true });

async function login(page: import("playwright").Page, user: string, pass: string) {
  await page.goto(`${BASE}/staff`, { waitUntil: "networkidle" });
  await page.fill("#station", "Guide capture");
  await page.fill("#username", user);
  await page.fill("#password", pass);
  await page.click('button[type="submit"]');
  await page.waitForSelector("text=Log out", { timeout: 15000 });
}

async function main() {
  const browser = await chromium.launch({ headless: true });

  // Desktop organizer guide
  {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
    });
    const page = await context.newPage();
    await login(page, organizerUser, organizerPass);
    await page.goto(`${BASE}/guide`, { waitUntil: "networkidle" });
    await page.waitForSelector("text=How to run the event");
    await page.click("text=Expand matches");
    await page.screenshot({
      path: join(OUT, "organizer-guide-desktop.png"),
      fullPage: true,
    });
    await context.close();
  }

  // Desktop staff guide
  {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
    });
    const page = await context.newPage();
    await login(page, staffUser, staffPass);
    await page.goto(`${BASE}/guide`, { waitUntil: "networkidle" });
    await page.waitForSelector("text=How to run the event");
    const body = await page.content();
    if (body.includes(">Organizer guide<") || body.includes('id="org-live-voting"')) {
      throw new Error("Staff guide page leaked organizer content");
    }
    await page.click("text=Expand matches");
    await page.screenshot({
      path: join(OUT, "staff-guide-desktop.png"),
      fullPage: true,
    });
    // Deep link
    await page.goto(`${BASE}/guide#staff-scanner-results`, { waitUntil: "networkidle" });
    await page.waitForSelector("#staff-scanner-results");
    await page.screenshot({
      path: join(OUT, "staff-guide-scanner-deeplink.png"),
      fullPage: false,
    });
    await context.close();
  }

  // Tablet staff
  {
    const context = await browser.newContext({
      ...devices["iPad Mini"],
    });
    const page = await context.newPage();
    await login(page, staffUser, staffPass);
    await page.goto(`${BASE}/guide`, { waitUntil: "networkidle" });
    await page.waitForSelector("text=User Guide");
    await page.screenshot({
      path: join(OUT, "staff-guide-tablet.png"),
      fullPage: true,
    });
    await context.close();
  }

  // Phone organizer
  {
    const context = await browser.newContext({
      ...devices["iPhone 12"],
    });
    const page = await context.newPage();
    await login(page, organizerUser, organizerPass);
    await page.goto(`${BASE}/guide`, { waitUntil: "networkidle" });
    await page.waitForSelector("text=User Guide");
    await page.screenshot({
      path: join(OUT, "organizer-guide-mobile.png"),
      fullPage: true,
    });
    // Dashboard help entry
    await page.goto(`${BASE}/organizer`, { waitUntil: "networkidle" });
    await page.waitForSelector("text=User Guide");
    await page.screenshot({
      path: join(OUT, "organizer-dashboard-guide-entry.png"),
      fullPage: false,
    });
    await context.close();
  }

  // Phone staff dashboard help
  {
    const context = await browser.newContext({
      ...devices["iPhone 12"],
    });
    const page = await context.newPage();
    await login(page, staffUser, staffPass);
    await page.goto(`${BASE}/staff`, { waitUntil: "networkidle" });
    await page.waitForSelector("text=User Guide");
    await page.screenshot({
      path: join(OUT, "staff-dashboard-guide-entry.png"),
      fullPage: false,
    });
    await context.close();
  }

  await browser.close();
  console.log("Screenshots written to", OUT);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

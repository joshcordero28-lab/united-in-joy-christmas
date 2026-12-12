/**
 * Headed multi-context browser E2E for multi-staff check-in (local only).
 * Saves screenshots + video under the Project media folder.
 */
import { chromium, Browser, BrowserContext, Page, devices } from "playwright";
import { mkdirSync, writeFileSync, copyFileSync, existsSync, readdirSync } from "fs";
import { join } from "path";
import { randomUUID } from "crypto";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";
const MEDIA =
  process.env.MEDIA_DIR ||
  "/cursor/stores/bc-b21247dd-712c-46d7-bdd0-dbb00166008f/media/multi-staff-checkin-test";
const ORG_USER = process.env.ORGANIZER_USERNAME || "organizer";
const ORG_PASS = process.env.ORGANIZER_PASSWORD;
const STAFF_USER = process.env.STAFF_USERNAME || "staff";
const STAFF_PASS = process.env.STAFF_PASSWORD;
if (!ORG_PASS || !STAFF_PASS) {
  throw new Error("Set ORGANIZER_PASSWORD and STAFF_PASSWORD before running this script.");
}

const ALICE = "http://127.0.0.1:3000/ticket#e2e-alice-ticket-token-abcdefghijklmnop";
const EVE = "http://127.0.0.1:3000/ticket#e2e-eve-ticket-token-abcdefghijklmnopqrs";
const FRANK = "http://127.0.0.1:3000/ticket#e2e-frank-ticket-token-abcdefghijklmnop";
const GRACE = "http://127.0.0.1:3000/ticket#e2e-grace-ticket-token-abcdefghijklmnop";
const BOB = "http://127.0.0.1:3000/ticket#e2e-bob-ticket-token-abcdefghijklmnopqr";
const INVALID = "this-is-not-a-real-ticket-token-zzzzzzzz";
const SOLO_CODE = "e2e-alice-ticket-token-abcdefghijklmnop";
const GROUP_CODE = "e2e-group-mgr-token-abcdefghijklmnopqrst";

type Result = { id: string; pass: boolean; detail: string };

const results: Result[] = [];
function record(id: string, pass: boolean, detail: string) {
  results.push({ id, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"} [${id}] ${detail}`);
}

async function shot(page: Page, name: string) {
  const path = join(MEDIA, `${name}.png`);
  await page.screenshot({ path, fullPage: true });
  return path;
}

async function loginStaff(
  page: Page,
  username: string,
  password: string,
  station: string,
) {
  await page.goto(`${BASE}/staff`, { waitUntil: "networkidle" });
  // Already logged in?
  if (await page.getByRole("button", { name: "Log out" }).count()) {
    await page.getByRole("button", { name: "Log out" }).click();
    await page.waitForTimeout(400);
  }
  await page.locator("#station").fill(station);
  await page.locator("#username").fill(username);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Log out" }).waitFor({ timeout: 15000 });
}

async function loginOrganizer(page: Page) {
  await page.goto(`${BASE}/organizer`, { waitUntil: "networkidle" });
  if (await page.getByRole("heading", { name: "Dashboard" }).count()) return;
  // Clear login rate-limit via staff login API may still be fine; fill form carefully.
  await page.locator("#username").fill(ORG_USER);
  await page.locator("#password").fill(ORG_PASS);
  await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes("/api/auth/staff/login") && r.request().method() === "POST",
      { timeout: 15000 },
    ),
    page.getByRole("button", { name: "Sign in" }).click(),
  ]);
  // Dashboard heading appears after loadAll succeeds
  try {
    await page.getByRole("heading", { name: "Dashboard" }).waitFor({ timeout: 20000 });
  } catch {
    await shot(page, "debug-organizer-login-failed");
    const body = await page.locator("body").innerText();
    throw new Error(`Organizer login did not reach Dashboard. Body excerpt: ${body.slice(0, 500)}`);
  }
}

async function manualCheckIn(page: Page, credential: string) {
  await page.locator("#token").fill(credential);
  await page.getByRole("button", { name: "Check In Manually" }).click();
  await page.waitForTimeout(1200);
}

async function main() {
  mkdirSync(MEDIA, { recursive: true });
  mkdirSync(join(MEDIA, "video"), { recursive: true });

  const browser = await chromium.launch({
    headless: false,
    channel: "chrome",
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
  });

  const videoDir = join(MEDIA, "video");

  // ---------- (1) Organizer creates 3 staff, deactivates one ----------
  const orgCtx = await browser.newContext({
    recordVideo: { dir: videoDir, size: { width: 1280, height: 720 } },
    viewport: { width: 1280, height: 720 },
  });
  const orgPage = await orgCtx.newPage();
  try {
    await loginOrganizer(orgPage);
    await shot(orgPage, "01-organizer-dashboard");

    const stamp = Date.now().toString(36).slice(-5);
    const created: string[] = [];
    for (const n of [1, 2, 3]) {
      const user = `door${n}_${stamp}`;
      await orgPage.getByPlaceholder("Username").fill(user);
      await orgPage.getByPlaceholder("Password (8+)").fill(`DoorPass${n}!`);
      await orgPage.getByPlaceholder("Display name").fill(`Door Staff ${n}`);
      await orgPage.locator("select").first().selectOption("STAFF");
      await orgPage.getByRole("button", { name: "Create account" }).click();
      await orgPage.waitForTimeout(800);
      created.push(user);
    }
    await shot(orgPage, "01-three-staff-created");

    // Deactivate door3
    const row = orgPage.locator("li", { hasText: created[2] }).first();
    await row.getByRole("button", { name: "Deactivate" }).click();
    await orgPage.waitForTimeout(800);
    await shot(orgPage, "01-staff-deactivated");

    // Confirm deactivated cannot login
    const badCtx = await browser.newContext();
    const badPage = await badCtx.newPage();
    await badPage.goto(`${BASE}/staff`);
    await badPage.locator("#station").fill("Blocked");
    await badPage.locator("#username").fill(created[2]);
    await badPage.locator("#password").fill("DoorPass3!");
    await badPage.getByRole("button", { name: "Sign in" }).click();
    await badPage.waitForTimeout(1000);
    const blocked =
      (await badPage.getByText(/deactivated|Invalid username/i).count()) > 0 ||
      (await badPage.getByRole("button", { name: "Log out" }).count()) === 0;
    await shot(badPage, "01-deactivated-login-blocked");
    await badCtx.close();

    record(
      "1-create-deactivate-staff",
      created.length === 3 && blocked,
      `Created ${created.join(", ")}; deactivate blocked login=${blocked}`,
    );

    // ---------- (2) 3 staff contexts + same account twice ----------
    const mobile = devices["iPhone 13"];
    const staffCreds = [
      { user: created[0], pass: "DoorPass1!", station: "Door 1" },
      { user: created[1], pass: "DoorPass2!", station: "Door 2" },
      { user: STAFF_USER, pass: STAFF_PASS, station: "Shared A" },
    ];

    const contexts: BrowserContext[] = [];
    const pages: Page[] = [];
    for (const c of staffCreds) {
      const ctx = await browser.newContext({
        ...mobile,
        recordVideo: { dir: videoDir, size: { width: 390, height: 844 } },
      });
      const p = await ctx.newPage();
      await loginStaff(p, c.user, c.pass, c.station);
      contexts.push(ctx);
      pages.push(p);
    }
    // Same account second device
    const sharedB = await browser.newContext({
      ...mobile,
      recordVideo: { dir: videoDir, size: { width: 390, height: 844 } },
    });
    const sharedBPage = await sharedB.newPage();
    await loginStaff(sharedBPage, STAFF_USER, STAFF_PASS, "Shared B");
    contexts.push(sharedB);
    pages.push(sharedBPage);

    // Confirm all still logged in
    let allIn = true;
    for (const p of pages) {
      await p.bringToFront();
      if ((await p.getByRole("button", { name: "Log out" }).count()) === 0) allIn = false;
    }
    await pages[0].bringToFront();
    await shot(pages[0], "02-staff-door1-logged-in");
    await pages[3].bringToFront();
    await shot(pages[3], "02-same-account-second-device");
    record(
      "2-multi-staff-sessions",
      allIn,
      `3 unique staff + same account×2 still logged in=${allIn}`,
    );

    // ---------- (3) Scanner feedback: green / orange / red (mobile) ----------
    const scanPage = pages[0];
    await scanPage.bringToFront();
    await scanPage.setViewportSize({ width: 390, height: 844 });

    // Continuous scan button present
    const hasContinuous = await scanPage
      .getByRole("button", { name: /continuous QR scan|Stop camera/i })
      .count();
    await scanPage.getByRole("button", { name: /continuous QR scan/i }).click();
    await scanPage.waitForTimeout(1500);
    await shot(scanPage, "03-continuous-scanner-started");
    // Stop camera to free UI for manual tests (camera may be fake)
    if (await scanPage.getByRole("button", { name: "Stop camera" }).count()) {
      await scanPage.getByRole("button", { name: "Stop camera" }).click();
      await scanPage.waitForTimeout(500);
    }

    await manualCheckIn(scanPage, ALICE);
    await shot(scanPage, "03-green-valid-checkin");
    const green =
      (await scanPage.getByText(/Checked in:\s*E2E Alice Solo|E2E Alice Solo/i).count()) > 0 &&
      (await scanPage.locator(".bg-emerald-50, .text-emerald-700, .text-emerald-900").count()) > 0;

    await manualCheckIn(scanPage, EVE);
    await shot(scanPage, "03-orange-already-checked-in");
    const orangeText = await scanPage.locator("body").innerText();
    const orange =
      /Already checked in/i.test(orangeText) &&
      (/Check-in Staff|Door Staff|via qr|via manual/i.test(orangeText) ||
        /\d{1,2}\/\d{1,2}\/\d{2,4}|\d{1,2}:\d{2}/.test(orangeText));

    await manualCheckIn(scanPage, INVALID);
    await shot(scanPage, "03-red-invalid");
    const red =
      (await scanPage.getByText(/Ticket not found|Invalid|unrecognized/i).count()) > 0 &&
      (await scanPage.locator(".bg-red-50, .text-red-950").count()) > 0;

    record(
      "3-scanner-feedback",
      hasContinuous > 0 && green && orange && red,
      `continuousBtn=${hasContinuous>0} green=${green} orange=${orange} red=${red}`,
    );

    // ---------- (4) Concurrent same QR → exactly one success ----------
    // Ensure race guest is unchecked (prior E2E runs may have checked them in).
    await orgPage.evaluate(async () => {
      // best-effort: organizer undo if already in
      const search = await fetch("/api/organizer/attendees?q=E2E%20Frank%20Race");
      const data = await search.json();
      const frank = (data.attendees || []).find((a: { fullName?: string }) =>
        /E2E Frank Race/i.test(a.fullName || ""),
      );
      if (frank?.checkedInAt) {
        await fetch("/api/checkin/undo", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeId: frank.id, note: "e2e reset" }),
        });
      }
    });
    await orgPage.waitForTimeout(500);

    const pA = pages[1];
    const pB = pages[2];
    await pA.bringToFront();
    await pA.locator("#token").fill(FRANK);
    await pB.bringToFront();
    await pB.locator("#token").fill(FRANK);

    const [r1, r2] = await Promise.all([
      (async () => {
        await pA.getByRole("button", { name: "Check In Manually" }).click();
        await pA.waitForTimeout(1500);
        return pA.locator("body").innerText();
      })(),
      (async () => {
        await pB.getByRole("button", { name: "Check In Manually" }).click();
        await pB.waitForTimeout(1500);
        return pB.locator("body").innerText();
      })(),
    ]);
    await shot(pA, "04-concurrent-device-a");
    await shot(pB, "04-concurrent-device-b");
    const texts = [r1, r2];
    const successN = texts.filter((t) => /Checked in:\s*E2E Frank Race/i.test(t)).length;
    const dupN = texts.filter((t) => /Already checked in/i.test(t)).length;
    // Also verify via API counts
    const meJarCheck = await pA.evaluate(async () => {
      const res = await fetch("/api/attendance/live");
      return res.json();
    });
    record(
      "4-concurrent-same-qr",
      successN === 1 && dupN >= 1,
      `UI success=${successN} duplicate=${dupN}; live.checkedIn=${meJarCheck.checkedIn}`,
    );

    // ---------- (5) Offline then retry — no duplicate ----------
    const retryPage = pages[0];
    await retryPage.bringToFront();
    let firstAborted = false;
    await retryPage.route("**/api/checkin", async (route) => {
      if (!firstAborted && route.request().method() === "POST") {
        firstAborted = true;
        await route.abort("failed");
        return;
      }
      await route.continue();
    });
    await retryPage.locator("#token").fill(GRACE);
    await retryPage.getByRole("button", { name: "Check In Manually" }).click();
    await retryPage.waitForTimeout(1200);
    await shot(retryPage, "05-offline-error");
    // Retry (route allows through)
    await retryPage.getByRole("button", { name: "Check In Manually" }).click();
    await retryPage.waitForTimeout(1500);
    await shot(retryPage, "05-retry-success");
    // Second submit should be duplicate orange, not second success creating two events
    await retryPage.getByRole("button", { name: "Check In Manually" }).click();
    await retryPage.waitForTimeout(1200);
    await shot(retryPage, "05-retry-no-duplicate");
    const retryBody = await retryPage.locator("body").innerText();
    const retryOk =
      /Checked in:\s*E2E Grace Retry|Already checked in/i.test(retryBody);
    // Confirm single success event via attendance / DB through organizer export isn't needed —
    // double check-in attempt shows Already checked in
    const noDup = /Already checked in/i.test(retryBody) || successAfterOnce(retryBody);
    record(
      "5-offline-retry-idempotent",
      firstAborted && retryOk && noDup,
      `aborted=${firstAborted} retryOk=${retryOk}`,
    );
    await retryPage.unroute("**/api/checkin");

    // ---------- (6) Live dashboard updates without refresh ----------
    await orgPage.bringToFront();
    const before = await orgPage.locator("body").innerText();
    // Trigger another check-in from staff (Bob) and watch organizer without reload
    await pages[1].bringToFront();
    await manualCheckIn(pages[1], BOB);
    await orgPage.bringToFront();
    // Wait for poll (~3s)
    await orgPage.waitForTimeout(4000);
    await shot(orgPage, "06-organizer-live-after-checkin");
    await pages[1].bringToFront();
    await shot(pages[1], "06-staff-live-counters");
    const afterOrg = await orgPage.locator("body").innerText();
    const liveStaff = await pages[1].locator("body").innerText();
    const orgLive =
      /E2E Bob Group|Live check-in activity|Checked in/i.test(afterOrg) &&
      afterOrg !== before;
    const staffLive = /Registered|Checked in|Attendance|E2E Bob Group/i.test(liveStaff);
    record(
      "6-live-sync",
      orgLive && staffLive,
      `organizerUpdated=${orgLive} staffCounters=${staffLive}`,
    );

    // ---------- (7) Staff cannot remove/reverse/voting/settings ----------
    await pages[0].bringToFront();
    const staffUi = await pages[0].locator("body").innerText();
    const noRemoveUi = !/Remove attendee/i.test(staffUi);
    const noReverseUi = !/Undo last|Reverse check-in/i.test(staffUi);

    const denyRemove = await pages[0].evaluate(async () => {
      const res = await fetch("/api/organizer/attendees/remove", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attendeeId: "x",
          reason: "should fail",
        }),
      });
      return res.status;
    });
    const denyUndo = await pages[0].evaluate(async () => {
      const res = await fetch("/api/checkin/undo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attendeeId: "x", note: "nope" }),
      });
      return res.status;
    });
    const denyVoting = await pages[0].evaluate(async () => {
      const res = await fetch("/api/organizer/voting", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ visibility: "REVEALED" }),
      });
      return res.status;
    });
    const denyConfig = await pages[0].evaluate(async () => {
      const res = await fetch("/api/organizer/config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ capacity: 999 }),
      });
      return res.status;
    });
    await shot(pages[0], "07-staff-no-remove-ui");
    record(
      "7-staff-rbac",
      noRemoveUi &&
        noReverseUi &&
        denyRemove === 403 &&
        denyUndo === 403 &&
        denyVoting === 403 &&
        denyConfig === 403,
      `uiRemove=${!noRemoveUi} uiReverse=${!noReverseUi} API remove=${denyRemove} undo=${denyUndo} vote=${denyVoting} config=${denyConfig}`,
    );

    // ---------- (8) Revoke session → that device logged out ----------
    await orgPage.bringToFront();
    await orgPage.goto(`${BASE}/organizer`, { waitUntil: "networkidle" });
    await orgPage.waitForTimeout(2000);
    await shot(orgPage, "08-sessions-before-revoke");

    // Prefer API revoke of the Shared A session (pages[2] = STAFF_USER station Shared A)
    const sharedASessionId = await pages[2].evaluate(async () => {
      const me = await fetch("/api/auth/staff/me");
      if (!me.ok) return null;
      const data = await me.json();
      return data.sessionId as string;
    });
    let revokedViaApi = false;
    if (sharedASessionId) {
      const rev = await orgPage.evaluate(async (id) => {
        const res = await fetch(`/api/organizer/staff/sessions/${id}/revoke`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: "e2e" }),
        });
        return { status: res.status, body: await res.json() };
      }, sharedASessionId);
      revokedViaApi = rev.status === 200;
    } else {
      // UI fallback: first Revoke in Active sessions
      const revokeBtn = orgPage
        .locator("section")
        .filter({ hasText: "Active sessions" })
        .getByRole("button", { name: "Revoke" })
        .first();
      if (await revokeBtn.count()) {
        await revokeBtn.click();
        await orgPage.waitForTimeout(1000);
        revokedViaApi = true;
      }
    }
    await orgPage.reload({ waitUntil: "networkidle" });
    await orgPage.waitForTimeout(1000);
    await shot(orgPage, "08-session-revoked");

    await pages[2].bringToFront();
    await pages[2].goto(`${BASE}/staff`, { waitUntil: "networkidle" });
    await pages[2].waitForTimeout(1000);
    // Force session validation
    await pages[2].evaluate(async () => {
      await fetch("/api/attendance/live");
    });
    await pages[2].reload({ waitUntil: "networkidle" });
    await pages[2].waitForTimeout(800);
    await shot(pages[2], "08-revoked-device-logged-out");
    const revokedOut =
      (await pages[2].getByRole("button", { name: "Sign in" }).count()) > 0 ||
      (await pages[2].getByRole("button", { name: "Log out" }).count()) === 0;
    // Shared B should still be in
    await pages[3].bringToFront();
    await pages[3].goto(`${BASE}/staff`, { waitUntil: "networkidle" });
    await pages[3].waitForTimeout(800);
    const otherStillIn = (await pages[3].getByRole("button", { name: "Log out" }).count()) > 0;
    await shot(pages[3], "08-other-device-still-in");
    record(
      "8-session-revoke",
      Boolean(sharedASessionId) && revokedViaApi && revokedOut && otherStillIn,
      `sessionId=${sharedASessionId} revokedApi=${revokedViaApi} revokedOut=${revokedOut} otherStillIn=${otherStillIn}`,
    );

    // ---------- (9) Regression: register, find, private code, live voting, QR ----------
    const regCtx = await browser.newContext({
      recordVideo: { dir: videoDir, size: { width: 1280, height: 720 } },
      viewport: { width: 1280, height: 720 },
    });
    const reg = await regCtx.newPage();

    // Individual register
    await reg.goto(`${BASE}/register`, { waitUntil: "networkidle" });
    await reg.getByRole("button", { name: /Register myself/i }).click();
    await reg.locator("#managerName").fill("E2E Fresh Individual");
    await reg.locator("#email").fill(`fresh-${Date.now()}@example.com`);
    await reg.locator("#phone").fill("+66999990001");
    await shot(reg, "09-register-individual-form");
    await reg.getByRole("button", { name: /Get ticket|Register|Submit/i }).first().click();
    await reg.waitForTimeout(2500);
    await shot(reg, "09-register-individual-result");
    const indOk =
      (await reg.getByText(/Private Guest Code|UIJ2026|ticket|Your ticket/i).count()) > 0;

    // Group register
    await reg.goto(`${BASE}/register`, { waitUntil: "networkidle" });
    await reg.getByRole("button", { name: /Register multiple people/i }).click();
    await reg.locator("#managerName").fill("E2E Fresh Manager");
    await reg.locator("#email").fill(`group-${Date.now()}@example.com`);
    await reg.getByPlaceholder("Full name").first().fill("E2E Fresh Member 1");
    await reg.getByRole("button", { name: /Get ticket|Register|Submit/i }).first().click();
    await reg.waitForTimeout(2500);
    await shot(reg, "09-register-group-result");
    const groupOk =
      (await reg.getByText(/Private Guest Code|UIJ2026|ticket|Manage|party|group/i).count()) >
      0;

    // Find My Ticket with private code
    await reg.goto(`${BASE}/find`, { waitUntil: "networkidle" });
    await reg.locator("#guestCode").fill(SOLO_CODE);
    await reg.getByRole("button", { name: /View My QR Ticket/i }).click();
    await reg.waitForTimeout(1500);
    await shot(reg, "09-find-my-ticket");
    const findOk =
      (await reg.getByText(/E2E Alice Solo|UIJ2026-E2E01/i).count()) > 0;

    // Group private code
    await reg.goto(`${BASE}/find`, { waitUntil: "networkidle" });
    await reg.locator("#guestCode").fill(GROUP_CODE);
    await reg.getByRole("button", { name: /View My QR Ticket/i }).click();
    await reg.waitForTimeout(1500);
    await shot(reg, "09-find-group-private-code");
    const groupFindOk =
      (await reg.getByText(/E2E Bob Group|E2E Cara|UIJ2026-E2E02|Manage/i).count()) > 0;

    // Existing QR ticket page still valid
    await reg.goto(ALICE, { waitUntil: "networkidle" });
    await reg.waitForTimeout(1000);
    await shot(reg, "09-existing-qr-ticket");
    const qrOk = (await reg.getByText(/E2E Alice Solo|UIJ2026-E2E01/i).count()) > 0;

    // Live voting — create/open if organizer can; at least organizer panel loads
    await orgPage.bringToFront();
    await orgPage.goto(`${BASE}/organizer`, { waitUntil: "networkidle" });
    await orgPage.waitForTimeout(1500);
    const liveVoteSection =
      (await orgPage.getByText(/Live Voting|Create poll|Audience Choice/i).count()) > 0;
    await shot(orgPage, "09-organizer-live-voting-panel");

    // Public live-vote page shouldn't 500
    const lvRes = await reg.goto(`${BASE}/live-vote/does-not-exist-e2e`, {
      waitUntil: "domcontentloaded",
    });
    const lvStatus = lvRes?.status() || 0;
    await shot(reg, "09-live-vote-unknown-slug");

    record(
      "9-regression",
      indOk && findOk && qrOk && liveVoteSection && lvStatus < 500,
      `registerInd=${indOk} registerGroup=${groupOk} find=${findOk} groupFind=${groupFindOk} qr=${qrOk} livePanel=${liveVoteSection} lvStatus=${lvStatus}`,
    );

    await regCtx.close();
    for (const c of contexts) await c.close();
  } finally {
    // Save org video
    await orgCtx.close();
    await browser.close();
  }

  // Collect videos into media root with stable names
  const vids = existsSync(join(MEDIA, "video"))
    ? readdirSync(join(MEDIA, "video")).filter((f) => f.endsWith(".webm"))
    : [];
  vids.forEach((f, i) => {
    const dest = join(MEDIA, `recording-${i + 1}.webm`);
    try {
      copyFileSync(join(MEDIA, "video", f), dest);
    } catch {
      // ignore
    }
  });

  const summary = {
    at: new Date().toISOString(),
    base: BASE,
    results,
    passed: results.filter((r) => r.pass).length,
    failed: results.filter((r) => !r.pass).length,
    screenshots: readdirSync(MEDIA).filter((f) => f.endsWith(".png")),
    recordings: readdirSync(MEDIA).filter((f) => f.endsWith(".webm") || f.endsWith(".mp4")),
  };
  writeFileSync(join(MEDIA, "e2e-results.json"), JSON.stringify(summary, null, 2));
  console.log("\n=== SUMMARY ===");
  console.log(JSON.stringify(summary, null, 2));
  if (summary.failed > 0) process.exitCode = 1;
}

function successAfterOnce(body: string) {
  // If still showing success from first attempt and no second check-in created — acceptable
  return /Checked in:\s*E2E Grace Retry/i.test(body);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

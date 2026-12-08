/**
 * Role-based User Guide access tests (local Postgres + running server).
 * Usage: BASE_URL=http://127.0.0.1:3000 npx tsx scripts/test-user-guide-access.ts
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
  opts: RequestInit & { jar?: Jar; redirect?: RequestRedirect } = {},
): Promise<{ res: Response; text: string; json: Record<string, unknown> }> {
  const headers = new Headers(opts.headers || {});
  if (opts.jar && opts.jar.size) headers.set("cookie", cookieHeader(opts.jar));
  if (opts.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers,
    redirect: opts.redirect || "manual",
  });
  if (opts.jar) storeCookies(opts.jar, res);
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = {};
  }
  return { res, text, json };
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

async function clearLoginLimits() {
  await prisma.rateLimitBucket.deleteMany({
    where: { id: { startsWith: "staff-login:" } },
  });
}

async function login(username: string, password: string): Promise<Jar> {
  const jar: Jar = new Map();
  let last: { res: Response; json: Record<string, unknown> } | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await clearLoginLimits();
    last = await req("/api/auth/staff/login", {
      method: "POST",
      jar,
      body: JSON.stringify({ username, password, stationId: "guide-test" }),
      redirect: "follow",
    });
    if (last.res.ok) return jar;
    if (last.res.status !== 429) break;
  }
  assert(false, `Login failed for ${username}: ${JSON.stringify(last?.json)}`);
}

async function main() {
  const organizerUser = process.env.ORGANIZER_USERNAME;
  const organizerPass = process.env.ORGANIZER_PASSWORD;
  const staffUser = process.env.STAFF_USERNAME;
  const staffPass = process.env.STAFF_PASSWORD;
  assert(organizerUser && organizerPass, "ORGANIZER_USERNAME/PASSWORD required");
  assert(staffUser && staffPass, "STAFF_USERNAME/PASSWORD required");

  console.log("1) Unauthenticated API → 401, no guides");
  {
    const { res, json, text } = await req("/api/guide");
    assert(res.status === 401, `expected 401, got ${res.status}`);
    assert(!("guides" in json), "unauth must not include guides");
    assert(!text.toLowerCase().includes("live voting"), "unauth body must not leak organizer guide");
    assert(!text.toLowerCase().includes("staff accounts"), "unauth body must not leak organizer guide");
  }

  console.log("2) Unauthenticated /guide → redirect (not 200 with content)");
  {
    const { res, text } = await req("/guide");
    assert(
      res.status === 307 || res.status === 302 || res.status === 303 || res.status === 308,
      `expected redirect, got ${res.status}`,
    );
    const loc = res.headers.get("location") || "";
    assert(loc.includes("/staff"), `expected redirect to /staff, got ${loc}`);
    assert(!text.toLowerCase().includes("organizer guide"), "redirect body must not leak guide");
  }

  console.log("3) Staff API → staff guide only");
  {
    const jar = await login(staffUser!, staffPass!);
    const { res, json, text } = await req("/api/guide", { jar, redirect: "follow" });
    assert(res.status === 200, `staff guide API ${res.status}`);
    assert(json.role === "STAFF", `role ${json.role}`);
    const ids = json.guideIds as string[];
    assert(Array.isArray(ids) && ids.includes("staff"), "missing staff guide id");
    assert(!ids.includes("organizer"), "staff must not receive organizer guide id");
    const guides = json.guides as { id: string; title: string; sections: { id: string }[] }[];
    assert(guides.every((g) => g.id === "staff"), "staff payload has non-staff docs");
    assert(!text.includes("Staff accounts & sessions"), "staff API leaked organizer section wording");
    assert(!text.includes("org-live-voting"), "staff API leaked organizer section id");
    assert(!text.includes("Permanently Delete"), "staff API leaked organizer-only action");
    assert(text.includes("staff-scanner-results") || text.includes("Start continuous QR scan"), "staff content missing");
  }

  console.log("4) Staff HTML /guide → no organizer sections");
  {
    const jar = await login(staffUser!, staffPass!);
    const { res, text } = await req("/guide", { jar, redirect: "follow" });
    assert(res.status === 200, `staff /guide ${res.status}`);
    assert(text.includes("Staff guide") || text.includes("How to run the event"), "staff page missing guide chrome");
    assert(!text.includes('id="org-live-voting"'), "staff HTML includes organizer section id");
    assert(!text.includes("Staff accounts &amp; sessions") && !text.includes("Create account"), "staff HTML leaked staff-admin copy");
    // Organizer guide title should not appear as a document heading for staff.
    assert(!text.includes(">Organizer guide<"), "staff HTML shows Organizer guide title");
  }

  console.log("5) Organizer API → staff + organizer guides");
  {
    const jar = await login(organizerUser!, organizerPass!);
    const { res, json } = await req("/api/guide", { jar, redirect: "follow" });
    assert(res.status === 200, `organizer guide API ${res.status}`);
    assert(json.role === "ORGANIZER", `role ${json.role}`);
    const ids = json.guideIds as string[];
    assert(ids.includes("staff") && ids.includes("organizer"), `expected both guides, got ${ids}`);
  }

  console.log("6) Organizer HTML includes both guides + last updated");
  {
    const jar = await login(organizerUser!, organizerPass!);
    const { res, text } = await req("/guide", { jar, redirect: "follow" });
    assert(res.status === 200, `organizer /guide ${res.status}`);
    assert(text.includes("Organizer guide") || text.includes("org-dashboard"), "missing organizer content");
    assert(text.includes("Staff guide") || text.includes("staff-getting-started"), "missing staff content for organizer");
    assert(text.includes("Last updated"), "missing last updated");
  }

  console.log("OK — user guide RBAC checks passed");
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

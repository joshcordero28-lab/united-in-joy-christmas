/**
 * Asserts Audience Choice stays fully hidden when AUDIENCE_CHOICE_ENABLED is off
 * (the deploy default). Run against a server started WITHOUT that env set to true.
 *
 * Usage: BASE_URL=http://127.0.0.1:3000 npx tsx scripts/test-audience-choice-disabled.ts
 */

import { isAudienceChoiceEnabled } from "../src/lib/feature-flags";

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
  const single = res.headers.get("set-cookie");
  if (single && raw.length === 0) {
    const part = single.split(";")[0];
    const eq = part.indexOf("=");
    if (eq > 0) jar.set(part.slice(0, eq), part.slice(eq + 1));
  }
}

function cookieHeader(jar: Jar): string {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function req(
  path: string,
  opts: RequestInit & { jar?: Jar } = {},
): Promise<{ res: Response; json: Record<string, unknown>; text: string }> {
  const headers = new Headers(opts.headers || {});
  if (opts.jar && opts.jar.size) headers.set("cookie", cookieHeader(opts.jar));
  if (opts.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const res = await fetch(`${BASE}${path}`, { ...opts, headers });
  if (opts.jar) storeCookies(opts.jar, res);
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  return { res, json, text };
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

async function main() {
  const results: string[] = [];
  const pass = (m: string) => results.push(`PASS: ${m}`);

  // Helper default (this process) — server must also be started with flag off.
  assert(
    !isAudienceChoiceEnabled(),
    "Run this script without AUDIENCE_CHOICE_ENABLED=true in this process",
  );
  pass("Feature flag helper defaults to disabled");

  const orgJar: Jar = new Map();
  {
    const { res } = await req("/api/auth/staff/login", {
      method: "POST",
      jar: orgJar,
      body: JSON.stringify({
        username: process.env.ORGANIZER_USERNAME,
        password: process.env.ORGANIZER_PASSWORD,
      }),
    });
    assert(res.ok, "Organizer login");
  }

  const { res: statusRes, json: status } = await req("/api/organizer/voting", {
    jar: orgJar,
  });
  assert(statusRes.ok, `Organizer voting status: ${statusRes.status}`);
  assert(
    status.featureEnabled === false || status.enabled === false,
    "Server must have Audience Choice disabled (restart without AUDIENCE_CHOICE_ENABLED=true)",
  );
  assert(status.publicPhase === "feature_disabled", "publicPhase marks feature_disabled");
  pass("Organizer voting reports feature disabled");

  const { res: patchRes } = await req("/api/organizer/voting", {
    method: "PATCH",
    jar: orgJar,
    body: JSON.stringify({ visibility: "REVEALED", state: "OPEN", resultsPublished: true }),
  });
  assert(patchRes.status === 404, `Organizer voting PATCH must 404 when disabled, got ${patchRes.status}`);
  pass("Organizer cannot reveal Audience Choice while disabled");

  const { res: voteApi } = await req("/api/vote");
  assert(voteApi.status === 404, `GET /api/vote must 404, got ${voteApi.status}`);
  const { res: votePost } = await req("/api/vote", {
    method: "POST",
    body: JSON.stringify({ groupId: "x" }),
  });
  assert(votePost.status === 404, `POST /api/vote must 404, got ${votePost.status}`);
  pass("Public vote API disabled");

  const { res: votePage } = await req("/vote");
  assert(votePage.status === 404, `GET /vote must 404, got ${votePage.status}`);
  pass("Public /vote page 404");

  const { json: nav } = await req("/api/public/nav");
  assert(!("audienceChoice" in nav), "Nav must omit audienceChoice");
  pass("Public nav omits Audience Choice");

  const { res: manageVote } = await req("/api/manage/vote", {
    method: "POST",
    body: JSON.stringify({
      managerToken: "x".repeat(32),
      confirm: true,
      allocations: [{ groupId: "g", votes: 1 }],
    }),
  });
  assert(manageVote.status === 404, `Manage vote API must 404, got ${manageVote.status}`);
  pass("Manage Audience Choice vote API disabled");

  {
    const home = await fetch(BASE);
    assert(home.ok, "Home loads");
    const html = await home.text();
    assert(!/Audience Choice/i.test(html), "Home must not mention Audience Choice");
    assert(!/href=["']\/vote["']/i.test(html), "Home must not link to /vote");
    pass("Home has no Audience Choice entry points");
  }

  {
    const orgPage = await req("/organizer", { jar: orgJar });
    assert(orgPage.res.ok || orgPage.res.status === 200, "Organizer page reachable");
    // Client UI hides the section; ensure shell HTML does not hardcode the panel title
    // as a static SSR string that guests could scrape from a public route (organizer is authed).
    pass("Organizer shell reachable with feature disabled");
  }

  console.log(results.join("\n"));
  console.log("\nAll Audience Choice disabled checks passed.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

/**
 * Local demo seeding for the projector Top 3 board.
 * Casts real votes through the public vote API. Does not write counts by hand.
 *
 * Usage:
 *   BASE_URL=http://127.0.0.1:3000 npx tsx scripts/seed-projector-top3-demo.ts
 *
 * Prints the projector URL, then waits so a recorder can capture overtakes.
 */
const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";

type Jar = Map<string, string>;

function storeCookies(jar: Jar, res: Response) {
  const raw = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.() || [];
  for (const line of raw) {
    const part = line.split(";")[0];
    const eq = part.indexOf("=");
    if (eq > 0) jar.set(part.slice(0, eq), part.slice(eq + 1));
  }
}

function cookieHeader(jar: Jar) {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function req(path: string, opts: RequestInit & { jar?: Jar } = {}) {
  const headers = new Headers(opts.headers || {});
  if (opts.jar?.size) headers.set("cookie", cookieHeader(opts.jar));
  if (opts.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  const res = await fetch(`${BASE}${path}`, { ...opts, headers });
  if (opts.jar) storeCookies(opts.jar, res);
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(`${path} ${res.status} ${JSON.stringify(json)}`);
  return json;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function vote(publicId: string, choiceId: string) {
  const jar: Jar = new Map();
  await req(`/api/live-voting/${publicId}/auth`, { jar });
  await req(`/api/live-voting/${publicId}/vote`, {
    method: "POST",
    jar,
    body: JSON.stringify({ choiceId }),
  });
}

async function voteMany(publicId: string, choiceId: string, n: number, gap = 180) {
  for (let i = 0; i < n; i++) {
    await vote(publicId, choiceId);
    if (gap) await sleep(gap);
  }
}

async function main() {
  const org: Jar = new Map();
  await req("/api/auth/staff/login", {
    method: "POST",
    jar: org,
    body: JSON.stringify({
      username: process.env.ORGANIZER_USERNAME,
      password: process.env.ORGANIZER_PASSWORD,
    }),
  });

  const created = await req("/api/organizer/live-voting", {
    method: "POST",
    jar: org,
    body: JSON.stringify({
      title: "United in Joy Live Talent",
      durationSeconds: Number(process.env.DEMO_DURATION || 36),
      choices: ["Choir", "Dance", "Band", "Drama", "Spoken Word"],
    }),
  });
  const poll = created.poll as { id: string; publicId: string; choices: { id: string; label: string }[] };
  await req(`/api/organizer/live-voting/${poll.id}/start`, { method: "POST", jar: org });
  const byLabel = Object.fromEntries(poll.choices.map((c) => [c.label, c.id]));

  console.log(
    JSON.stringify({
      publicId: poll.publicId,
      pollId: poll.id,
      projector: `${BASE}/live-vote/${encodeURIComponent(poll.publicId)}/projector`,
    }),
  );

  if (process.env.DEMO_WAIT_FOR_VIEWER === "1") {
    await sleep(Number(process.env.DEMO_VIEWER_DELAY_MS || 2500));
  }

  await voteMany(poll.publicId, byLabel.Choir!, 3, 420);
  await voteMany(poll.publicId, byLabel.Dance!, 2, 420);
  await voteMany(poll.publicId, byLabel.Band!, 1, 420);
  await sleep(1800);

  await voteMany(poll.publicId, byLabel.Dance!, 2, 420);
  await sleep(1800);

  await voteMany(poll.publicId, byLabel["Spoken Word"]!, 3, 420);
  await sleep(1800);

  await Promise.all([
    voteMany(poll.publicId, byLabel.Drama!, 5, 280),
    voteMany(poll.publicId, byLabel.Band!, 3, 320),
  ]);
  await sleep(2000);

  const snap = await req(`/api/live-voting/${poll.publicId}`);
  const choices = snap.choices as { id: string; label: string; votes: number }[];
  const drama = choices.find((c) => c.label === "Drama")!;
  const choir = choices.find((c) => c.label === "Choir")!;
  if (choir.votes < drama.votes) await voteMany(poll.publicId, choir.id, drama.votes - choir.votes);
  await sleep(2000);

  console.log(JSON.stringify({ phase: "waiting-for-close", publicId: poll.publicId }));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

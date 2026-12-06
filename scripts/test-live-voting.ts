/**
 * Live Voting acceptance checks.
 * Usage: BASE_URL=http://127.0.0.1:3000 npx tsx scripts/test-live-voting.ts
 */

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
}

function cookieHeader(jar: Jar): string {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function req(
  path: string,
  opts: RequestInit & { jar?: Jar } = {},
): Promise<{ res: Response; json: Record<string, unknown> }> {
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
  return { res, json };
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function clearLimits() {
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient();
  await prisma.rateLimitBucket.deleteMany({
    where: {
      OR: [
        { id: { startsWith: "register:" } },
        { id: { startsWith: "live-voter-login:" } },
        { id: { startsWith: "live-vote:" } },
        { id: { startsWith: "voter-login:" } },
        { id: { startsWith: "checkin:" } },
      ],
    },
  });
  await prisma.$disconnect();
}

async function main() {
  const results: string[] = [];
  const pass = (m: string) => results.push(`PASS: ${m}`);
  await clearLimits();
  const stamp = Date.now();

  const orgJar: Jar = new Map();
  const staffJar: Jar = new Map();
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
    pass("Organizer login");
  }
  {
    const { res } = await req("/api/auth/staff/login", {
      method: "POST",
      jar: staffJar,
      body: JSON.stringify({
        username: process.env.STAFF_USERNAME,
        password: process.env.STAFF_PASSWORD,
      }),
    });
    assert(res.ok, "Staff login");
    pass("Staff login");
  }

  // Staff cannot create polls
  {
    const { res, json } = await req("/api/organizer/live-voting", {
      method: "POST",
      jar: staffJar,
      body: JSON.stringify({ title: "Nope", choices: ["A", "B"] }),
    });
    assert(res.status === 403, `Staff create rejected: ${res.status} ${JSON.stringify(json)}`);
    pass("Staff cannot create live polls");
  }

  // Create draft with custom duration 1:30
  const { res: createRes, json: createJson } = await req("/api/organizer/live-voting", {
    method: "POST",
    jar: orgJar,
    body: JSON.stringify({
      title: `Talent Round ${stamp}`,
      durationSeconds: 90,
      choices: ["Alice", "Bob", "Carol"],
    }),
  });
  assert(createRes.ok, `Create poll: ${JSON.stringify(createJson)}`);
  let poll = createJson.poll as {
    id: string;
    publicId: string;
    durationSeconds: number;
    choices: { id: string; label: string }[];
    phase: string;
    voteUrl: string;
    projectorUrl: string;
  };
  assert(poll.durationSeconds === 90, "Duration 90s");
  assert(poll.choices.length === 3, "Three choices");
  assert(poll.phase === "draft", "Draft phase");
  pass("Create draft poll with 1:30 duration");

  // Delete a choice + rename via PATCH
  const { res: patchRes, json: patchJson } = await req(`/api/organizer/live-voting/${poll.id}`, {
    method: "PATCH",
    jar: orgJar,
    body: JSON.stringify({
      title: `Talent Round ${stamp}`,
      durationSeconds: 90,
      choices: [
        { id: poll.choices[0].id, label: "Alice Act", sortOrder: 0 },
        { id: poll.choices[1].id, label: "Bob Band", sortOrder: 1 },
      ],
    }),
  });
  assert(patchRes.ok, `Patch poll: ${JSON.stringify(patchJson)}`);
  poll = patchJson.poll as typeof poll;
  assert(poll.choices.length === 2, "Two choices after delete");
  assert(
    poll.choices.map((c) => c.label).join("|") === "Alice Act|Bob Band",
    "Renamed choices",
  );
  pass("Add/rename/delete choices in draft");

  // Public snapshot before start
  {
    const { res, json } = await req(`/api/live-voting/${poll.publicId}`);
    assert(res.ok, "Public snapshot before start");
    assert(json.phase === "waiting", `Expected waiting, got ${json.phase}`);
    assert(json.title === `Talent Round ${stamp}`, "Title on public page");
    pass("QR/public page shows waiting before start");
  }

  // Register + check in two guests
  const guests: { token: string; jar: Jar; name: string }[] = [];
  for (const label of ["G1", "G2"]) {
    const { res, json } = await req("/api/register", {
      method: "POST",
      body: JSON.stringify({
        managerName: `Live ${label} ${stamp}`,
        phone: `92${String(stamp).slice(-7)}${label === "G1" ? "1" : "2"}`,
        email: `live.${label}.${stamp}@example.com`,
        attendees: [{ fullName: `Live ${label} ${stamp}` }],
        confirmNewPerson: true,
        idempotencyKey: `live-${label}-${stamp}`,
      }),
    });
    assert(res.ok, `Register ${label}: ${JSON.stringify(json)}`);
    const attendees = json.attendees as { ticketToken: string; id: string }[];
    const token = attendees[0].ticketToken;
    const attendeeId = attendees[0].id;

    // Check-in via organizer action path used by staff check-in API
    const check = await req("/api/checkin", {
      method: "POST",
      jar: orgJar,
      body: JSON.stringify({ token, method: "manual" }),
    });
    assert(check.res.ok, `Check-in ${label}: ${JSON.stringify(check.json)}`);

    const jar: Jar = new Map();
    guests.push({ token, jar, name: label });
    void attendeeId;
  }
  pass("Registered and checked in two guests");

  // Start voting
  const startAt = Date.now();
  const { res: startRes, json: startJson } = await req(
    `/api/organizer/live-voting/${poll.id}/start`,
    { method: "POST", jar: orgJar },
  );
  assert(startRes.ok, `Start: ${JSON.stringify(startJson)}`);
  poll = startJson.poll as typeof poll & {
    opensAt: string;
    closesAt: string;
    remainingMs: number;
    phase: string;
  };
  assert(poll.phase === "open", "Phase open after start");
  assert(typeof poll.opensAt === "string" && typeof poll.closesAt === "string", "Timestamps set");
  const windowMs =
    new Date(poll.closesAt).getTime() - new Date(poll.opensAt).getTime();
  assert(Math.abs(windowMs - 90_000) < 2000, `Window ~90s got ${windowMs}`);
  pass("Start voting locks duration and opens timer");

  // Staff cannot close
  {
    const { res } = await req(`/api/organizer/live-voting/${poll.id}/close`, {
      method: "POST",
      jar: staffJar,
    });
    assert(res.status === 403, "Staff cannot close");
    pass("Staff cannot close poll");
  }

  // Guest auth + vote
  const choiceA = (startJson.poll as { choices: { id: string; label: string }[] }).choices[0];
  const choiceB = (startJson.poll as { choices: { id: string; label: string }[] }).choices[1];

  for (const g of guests) {
    const { res, json } = await req(`/api/live-voting/${poll.publicId}/auth`, {
      method: "POST",
      jar: g.jar,
      body: JSON.stringify({ guestCode: g.token }),
    });
    assert(res.ok, `Auth ${g.name}: ${JSON.stringify(json)}`);
  }
  pass("Guests authenticate with Private Guest Code");

  // Late join remaining time should match server (not restart)
  {
    await sleep(800);
    const { res, json } = await req(`/api/live-voting/${poll.publicId}`);
    assert(res.ok, "Late snapshot");
    const remaining = json.remainingMs as number;
    const elapsed = Date.now() - startAt;
    assert(remaining < 90_000 - 500, `Remaining decreased: ${remaining}`);
    assert(
      Math.abs(remaining - (90_000 - elapsed)) < 3000,
      `Remaining tracks server elapsed (remaining=${remaining}, elapsed=${elapsed})`,
    );
    pass("Late join sees correct remaining time");
  }

  // First guest votes
  {
    const { res, json } = await req(`/api/live-voting/${poll.publicId}/vote`, {
      method: "POST",
      jar: guests[0].jar,
      body: JSON.stringify({ choiceId: choiceA.id }),
    });
    assert(res.ok, `Vote G1: ${JSON.stringify(json)}`);
    assert(json.message === "Your vote has been counted.", "Counted message");
    pass("Accepted vote counted");
  }

  // Duplicate vote same guest
  {
    const { res, json } = await req(`/api/live-voting/${poll.publicId}/vote`, {
      method: "POST",
      jar: guests[0].jar,
      body: JSON.stringify({ choiceId: choiceB.id }),
    });
    assert(res.status === 409, `Duplicate rejected: ${JSON.stringify(json)}`);
    pass("Duplicate vote rejected (refresh path)");
  }

  // Simultaneous duplicate from second jar with same guest code
  {
    const jar2: Jar = new Map();
    await req(`/api/live-voting/${poll.publicId}/auth`, {
      method: "POST",
      jar: jar2,
      body: JSON.stringify({ guestCode: guests[0].token }),
    });
    const [a, b] = await Promise.all([
      req(`/api/live-voting/${poll.publicId}/vote`, {
        method: "POST",
        jar: jar2,
        body: JSON.stringify({ choiceId: choiceB.id }),
      }),
      req(`/api/live-voting/${poll.publicId}/vote`, {
        method: "POST",
        jar: guests[0].jar,
        body: JSON.stringify({ choiceId: choiceB.id }),
      }),
    ]);
    assert(
      [a.res.status, b.res.status].includes(409),
      `Simultaneous duplicate rejected: ${a.res.status}/${b.res.status}`,
    );
    pass("Simultaneous duplicate votes rejected");
  }

  // Projector totals update without refresh semantics (API snapshot)
  {
    const { res, json } = await req(`/api/live-voting/${poll.publicId}`);
    assert(res.ok, "Projector snapshot");
    const choices = json.choices as { id: string; votes: number }[];
    const aVotes = choices.find((c) => c.id === choiceA.id)?.votes ?? 0;
    assert(aVotes >= 1, `Live tally shows vote: ${JSON.stringify(choices)}`);
    // No guest identifiers
    assert(!JSON.stringify(json).includes(guests[0].token), "No guest token in public snapshot");
    pass("Projector shows aggregate counts only");
  }

  // Second guest votes for B
  {
    const { res } = await req(`/api/live-voting/${poll.publicId}/vote`, {
      method: "POST",
      jar: guests[1].jar,
      body: JSON.stringify({ choiceId: choiceB.id }),
    });
    assert(res.ok, "G2 vote");
  }

  // Early close
  {
    const { res, json } = await req(`/api/organizer/live-voting/${poll.id}/close`, {
      method: "POST",
      jar: orgJar,
    });
    assert(res.ok, `Early close: ${JSON.stringify(json)}`);
    const closed = json.poll as { phase: string; result: { kind: string } };
    assert(closed.phase === "closed", "Closed after early close");
    pass("Manual early close");
  }

  // Late vote rejected
  {
    // Fresh guest
    const { res: regRes, json: reg } = await req("/api/register", {
      method: "POST",
      body: JSON.stringify({
        managerName: `Late ${stamp}`,
        phone: `93${String(stamp).slice(-8)}`,
        email: `late.${stamp}@example.com`,
        attendees: [{ fullName: `Late ${stamp}` }],
        confirmNewPerson: true,
        idempotencyKey: `live-late-${stamp}`,
      }),
    });
    assert(regRes.ok, "Late register");
    const token = (reg.attendees as { ticketToken: string }[])[0].ticketToken;
    await req("/api/checkin", {
      method: "POST",
      jar: orgJar,
      body: JSON.stringify({ token, method: "manual" }),
    });
    const lateJar: Jar = new Map();
    await req(`/api/live-voting/${poll.publicId}/auth`, {
      method: "POST",
      jar: lateJar,
      body: JSON.stringify({ guestCode: token }),
    });
    const { res, json } = await req(`/api/live-voting/${poll.publicId}/vote`, {
      method: "POST",
      jar: lateJar,
      body: JSON.stringify({ choiceId: choiceA.id }),
    });
    assert(res.status === 403, `Late vote rejected: ${JSON.stringify(json)}`);
    pass("Late votes rejected after close");
  }

  // Winner / tie / no-votes via duplicate polls
  {
    // Tie poll
    const { json: tieCreate } = await req("/api/organizer/live-voting", {
      method: "POST",
      jar: orgJar,
      body: JSON.stringify({
        title: `Tie ${stamp}`,
        durationSeconds: 30,
        choices: ["X", "Y"],
      }),
    });
    const tiePoll = tieCreate.poll as {
      id: string;
      publicId: string;
      choices: { id: string }[];
    };
    await req(`/api/organizer/live-voting/${tiePoll.id}/start`, {
      method: "POST",
      jar: orgJar,
    });
    // Reuse guests — they can vote on a new poll
    await req(`/api/live-voting/${tiePoll.publicId}/vote`, {
      method: "POST",
      jar: guests[0].jar,
      body: JSON.stringify({ choiceId: tiePoll.choices[0].id }),
    });
    await req(`/api/live-voting/${tiePoll.publicId}/vote`, {
      method: "POST",
      jar: guests[1].jar,
      body: JSON.stringify({ choiceId: tiePoll.choices[1].id }),
    });
    await req(`/api/organizer/live-voting/${tiePoll.id}/close`, {
      method: "POST",
      jar: orgJar,
    });
    const { json: tieSnap } = await req(`/api/live-voting/${tiePoll.publicId}`);
    assert((tieSnap.result as { kind: string }).kind === "tie", "Tie result");
    pass("Tie result highlighted");

    // No votes
    const { json: emptyCreate } = await req("/api/organizer/live-voting", {
      method: "POST",
      jar: orgJar,
      body: JSON.stringify({
        title: `Empty ${stamp}`,
        durationSeconds: 30,
        choices: ["OnlyA", "OnlyB"],
      }),
    });
    const emptyPoll = emptyCreate.poll as { id: string; publicId: string };
    await req(`/api/organizer/live-voting/${emptyPoll.id}/start`, {
      method: "POST",
      jar: orgJar,
    });
    await req(`/api/organizer/live-voting/${emptyPoll.id}/close`, {
      method: "POST",
      jar: orgJar,
    });
    const { json: emptySnap } = await req(`/api/live-voting/${emptyPoll.publicId}`);
    assert((emptySnap.result as { kind: string }).kind === "no_votes", "No votes");
    pass("No votes cast state");
  }

  // Auto-close with short duration
  {
    const { json: shortCreate } = await req("/api/organizer/live-voting", {
      method: "POST",
      jar: orgJar,
      body: JSON.stringify({
        title: `AutoClose ${stamp}`,
        durationSeconds: 5,
        choices: ["P", "Q"],
      }),
    });
    const short = shortCreate.poll as { id: string; publicId: string };
    const { json: started } = await req(`/api/organizer/live-voting/${short.id}/start`, {
      method: "POST",
      jar: orgJar,
    });
    const closesAt = new Date(
      (started.poll as { closesAt: string }).closesAt,
    ).getTime();
    await sleep(Math.max(0, closesAt - Date.now() + 400));
    const { json: after } = await req(`/api/live-voting/${short.publicId}`);
    assert(after.phase === "closed", `Auto-closed phase=${after.phase}`);
    // Vote after auto-close
    const { res: lateRes } = await req(`/api/live-voting/${short.publicId}/vote`, {
      method: "POST",
      jar: guests[0].jar,
      body: JSON.stringify({
        choiceId: (started.poll as { choices: { id: string }[] }).choices[0].id,
      }),
    });
    assert(lateRes.status === 403, "Vote after auto-close rejected");
    pass("Automatic close at zero rejects late votes");
  }

  // Duplicate poll
  {
    const { res, json } = await req(`/api/organizer/live-voting/${poll.id}/duplicate`, {
      method: "POST",
      jar: orgJar,
    });
    assert(res.ok, `Duplicate: ${JSON.stringify(json)}`);
    const dup = json.poll as { phase: string; choices: unknown[]; totalVotes: number };
    assert(dup.phase === "draft", "Duplicate is draft");
    assert(dup.totalVotes === 0, "Fresh votes");
    pass("Duplicate poll for new round");
  }

  // Refresh does not restart timer — reopen a short poll and compare remaining across snapshots
  {
    const { json: created } = await req("/api/organizer/live-voting", {
      method: "POST",
      jar: orgJar,
      body: JSON.stringify({
        title: `Refresh ${stamp}`,
        durationSeconds: 45,
        choices: ["R1", "R2"],
      }),
    });
    const p = created.poll as { id: string; publicId: string };
    const { json: s1 } = await req(`/api/organizer/live-voting/${p.id}/start`, {
      method: "POST",
      jar: orgJar,
    });
    const closesAt = (s1.poll as { closesAt: string }).closesAt;
    await sleep(1200);
    const { json: snap1 } = await req(`/api/live-voting/${p.publicId}`);
    await sleep(800);
    const { json: snap2 } = await req(`/api/live-voting/${p.publicId}`);
    assert(snap1.closesAt === closesAt && snap2.closesAt === closesAt, "closesAt stable");
    assert(
      (snap2.remainingMs as number) < (snap1.remainingMs as number),
      "Remaining decreases; timer not restarted",
    );
    pass("Refresh/reconnect keeps server closesAt");
  }

  console.log(results.join("\n"));
  console.log(`\nAll ${results.length} live voting checks passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

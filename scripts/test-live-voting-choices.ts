/**
 * Live Voting: large choice lists and poll deletion.
 * Usage: BASE_URL=http://127.0.0.1:3000 npx tsx scripts/test-live-voting-choices.ts
 */

import { PrismaClient } from "@prisma/client";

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

function labels(n: number, prefix = "Choice"): string[] {
  return Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}`);
}

type Poll = {
  id: string;
  publicId: string;
  title: string;
  status: string;
  phase: string;
  durationSeconds: number;
  choices: { id: string; label: string; sortOrder: number; votes: number }[];
  totalVotes: number;
  result: { kind: string; winners: { id: string; label: string; votes: number }[] } | null;
};

async function createPoll(jar: Jar, title: string, count: number, durationSeconds = 90) {
  const { res, json } = await req("/api/organizer/live-voting", {
    method: "POST",
    jar,
    body: JSON.stringify({
      title,
      durationSeconds,
      choices: labels(count),
    }),
  });
  assert(res.ok, `Create ${count}-choice poll: ${res.status} ${JSON.stringify(json)}`);
  const poll = json.poll as Poll;
  assert(poll.choices.length === count, `Saved ${count} choices, got ${poll.choices.length}`);
  return poll;
}

async function getOrganizerPoll(jar: Jar, id: string) {
  const { res, json } = await req(`/api/organizer/live-voting/${id}`, { jar });
  assert(res.ok, `Get organizer poll ${id}: ${JSON.stringify(json)}`);
  return json.poll as Poll;
}

async function vote(publicId: string, choiceId: string) {
  const jar: Jar = new Map();
  await req(`/api/live-voting/${publicId}/auth`, { jar });
  return req(`/api/live-voting/${publicId}/vote`, {
    method: "POST",
    jar,
    body: JSON.stringify({ choiceId }),
  });
}

async function main() {
  const results: string[] = [];
  const pass = (m: string) => {
    results.push(`PASS: ${m}`);
    console.log(`PASS: ${m}`);
  };

  const prisma = new PrismaClient();
  await prisma.rateLimitBucket.deleteMany({
    where: {
      OR: [
        { id: { startsWith: "live-vote-ip:" } },
        { id: { startsWith: "live-voter-login:" } },
      ],
    },
  });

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

  for (const count of [10, 25, 50, 100]) {
    const poll = await createPoll(orgJar, `Size ${count} ${stamp}`, count);
    const reloaded = await getOrganizerPoll(orgJar, poll.id);
    assert(reloaded.choices.length === count, `Reload kept ${count} choices`);
    assert(
      reloaded.choices.map((c) => c.label).join("|") === labels(count).join("|"),
      `${count}-choice labels retrieved in order`,
    );
    pass(`Create/save poll with ${count} choices`);
  }

  // Edit a 50+ poll, reopen, persist new labels/order
  {
    const poll = await createPoll(orgJar, `Edit 60 ${stamp}`, 60, 45);
    const reversed = [...poll.choices].reverse().map((c, index) => ({
      id: c.id,
      label: `Renamed ${60 - index}`,
      sortOrder: index,
    }));
    reversed.push({ label: "Extra last", sortOrder: reversed.length } as (typeof reversed)[number]);
    const { res, json } = await req(`/api/organizer/live-voting/${poll.id}`, {
      method: "PATCH",
      jar: orgJar,
      body: JSON.stringify({
        title: `Edited 61 ${stamp}`,
        durationSeconds: 50,
        choices: reversed,
      }),
    });
    assert(res.ok, `Patch 50+ poll: ${JSON.stringify(json)}`);
    const saved = json.poll as Poll;
    assert(saved.title === `Edited 61 ${stamp}`, "Edited title saved");
    assert(saved.durationSeconds === 50, "Edited duration saved");
    assert(saved.choices.length === 61, `Edited poll has 61 choices, got ${saved.choices.length}`);
    assert(saved.choices[0].label === "Renamed 60", "Reorder put last original first");
    assert(saved.choices[60].label === "Extra last", "Added choice saved at end");

    const reopened = await getOrganizerPoll(orgJar, poll.id);
    assert(reopened.choices.length === 61, "Reopen still has 61 choices");
    assert(reopened.choices[0].label === "Renamed 60", "Reopen kept edited order");
    pass("Edit and reopen a 50+ choice poll");
  }

  // Large poll: vote first, middle, and last; live results match
  {
    const poll = await createPoll(orgJar, `Vote span ${stamp}`, 50, 120);
    const { res: startRes, json: startJson } = await req(
      `/api/organizer/live-voting/${poll.id}/start`,
      { method: "POST", jar: orgJar },
    );
    assert(startRes.ok, `Start large poll: ${JSON.stringify(startJson)}`);
    const live = startJson.poll as Poll;
    const first = live.choices[0];
    const mid = live.choices[24];
    const last = live.choices[live.choices.length - 1];

    for (const [choice, n] of [
      [first, 3],
      [mid, 2],
      [last, 4],
    ] as const) {
      for (let i = 0; i < n; i++) {
        const { res, json } = await vote(live.publicId, choice.id);
        assert(res.ok, `Vote ${choice.label}: ${JSON.stringify(json)}`);
      }
    }

    const { res: snapRes, json: snap } = await req(`/api/live-voting/${live.publicId}`);
    assert(snapRes.ok, "Public snapshot for large poll");
    const choices = snap.choices as { id: string; votes: number }[];
    assert(choices.length === 50, "Public snapshot still has 50 choices");
    const byId = new Map(choices.map((c) => [c.id, c.votes]));
    assert(byId.get(first.id) === 3, `First tally ${byId.get(first.id)}`);
    assert(byId.get(mid.id) === 2, `Mid tally ${byId.get(mid.id)}`);
    assert(byId.get(last.id) === 4, `Last tally ${byId.get(last.id)}`);
    assert(snap.totalVotes === 9, `Total votes ${snap.totalVotes}`);
    pass("Votes across a large list including the last choice; live results match");

    await req(`/api/organizer/live-voting/${live.id}/close`, { method: "POST", jar: orgJar });
  }

  // Helper keeper poll that must survive other deletions
  const keeper = await createPoll(orgJar, `Keeper ${stamp}`, 3);
  const keeperChoiceIds = keeper.choices.map((c) => c.id);

  // Delete draft
  {
    const draft = await createPoll(orgJar, `Delete draft ${stamp}`, 12);
    const { res, json } = await req(`/api/organizer/live-voting/${draft.id}`, {
      method: "DELETE",
      jar: orgJar,
    });
    assert(res.ok, `Delete draft: ${JSON.stringify(json)}`);
    const gone = await prisma.livePoll.findUnique({ where: { id: draft.id } });
    assert(!gone, "Draft poll row removed");
    const leftoverChoices = await prisma.livePollChoice.count({ where: { pollId: draft.id } });
    assert(leftoverChoices === 0, "Draft choices removed");
    pass("Delete a draft poll");
  }

  // Active poll cannot be deleted until closed
  {
    const active = await createPoll(orgJar, `Active ${stamp}`, 4, 120);
    await req(`/api/organizer/live-voting/${active.id}/start`, { method: "POST", jar: orgJar });
    const { res, json } = await req(`/api/organizer/live-voting/${active.id}`, {
      method: "DELETE",
      jar: orgJar,
    });
    assert(res.status === 409, `Active delete blocked: ${res.status} ${JSON.stringify(json)}`);
    assert(
      String(json.error || "").toLowerCase().includes("close"),
      `Active delete error mentions close: ${json.error}`,
    );
    const still = await prisma.livePoll.findUnique({ where: { id: active.id } });
    assert(still?.status === "OPEN", "Active poll still present");
    pass("Active poll must be closed before delete");

    await req(`/api/organizer/live-voting/${active.id}/close`, { method: "POST", jar: orgJar });
    const { res: delClosed, json: delClosedJson } = await req(
      `/api/organizer/live-voting/${active.id}`,
      { method: "DELETE", jar: orgJar },
    );
    assert(delClosed.ok, `Delete closed poll: ${JSON.stringify(delClosedJson)}`);
    pass("Delete a closed poll after close");
  }

  // Completed poll with votes: delete removes votes/choices/results, leaves keeper
  {
    const done = await createPoll(orgJar, `Completed ${stamp}`, 8, 60);
    await req(`/api/organizer/live-voting/${done.id}/start`, { method: "POST", jar: orgJar });
    const started = await getOrganizerPoll(orgJar, done.id);
    await vote(started.publicId, started.choices[0].id);
    await vote(started.publicId, started.choices[started.choices.length - 1].id);
    await req(`/api/organizer/live-voting/${done.id}/close`, { method: "POST", jar: orgJar });
    const votesBefore = await prisma.livePollVote.count({ where: { pollId: done.id } });
    assert(votesBefore === 2, `Completed poll has votes (${votesBefore})`);

    const { res, json } = await req(`/api/organizer/live-voting/${done.id}`, {
      method: "DELETE",
      jar: orgJar,
    });
    assert(res.ok, `Delete completed: ${JSON.stringify(json)}`);
    assert(!(await prisma.livePoll.findUnique({ where: { id: done.id } })), "Completed poll gone");
    assert(
      (await prisma.livePollChoice.count({ where: { pollId: done.id } })) === 0,
      "Completed choices gone",
    );
    assert(
      (await prisma.livePollVote.count({ where: { pollId: done.id } })) === 0,
      "Completed votes gone",
    );
    const publicGone = await req(`/api/live-voting/${done.publicId}`);
    assert(publicGone.res.status === 404, "Deleted poll public results gone");

    const keeperNow = await getOrganizerPoll(orgJar, keeper.id);
    assert(keeperNow.choices.length === 3, "Keeper poll choices unchanged");
    assert(
      keeperNow.choices.every((c, i) => c.id === keeperChoiceIds[i]),
      "Keeper choice ids unchanged",
    );
    pass("Delete completed poll removes choices/votes without affecting other polls");
  }

  // Unauthorized deletes
  {
    const target = await createPoll(orgJar, `Authz ${stamp}`, 2);
    const staffDel = await req(`/api/organizer/live-voting/${target.id}`, {
      method: "DELETE",
      jar: staffJar,
    });
    assert(staffDel.res.status === 403, `Staff delete ${staffDel.res.status}`);
    const anonDel = await req(`/api/organizer/live-voting/${target.id}`, { method: "DELETE" });
    assert(anonDel.res.status === 403, `Unauthenticated delete ${anonDel.res.status}`);
    assert(await prisma.livePoll.findUnique({ where: { id: target.id } }), "Poll remains after denied deletes");
    pass("Staff and unauthenticated users cannot delete polls");
    await req(`/api/organizer/live-voting/${target.id}`, { method: "DELETE", jar: orgJar });
  }

  await prisma.$disconnect();
  console.log(`\nAll ${results.length} live voting choice/delete checks passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

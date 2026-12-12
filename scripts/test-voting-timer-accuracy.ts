/**
 * Timer sync and vote-count checks for Live Voting and Talent Show.
 * Usage: BASE_URL=http://127.0.0.1:3005 npx tsx scripts/test-voting-timer-accuracy.ts
 * Talent checks need AUDIENCE_CHOICE_ENABLED=true on that server.
 */

import { PrismaClient } from "@prisma/client";
import {
  clockOffsetMs,
  estimatedServerNowMs,
  remainingUntilDeadlineMs,
  wallClockDrifted,
} from "../src/lib/server-clock";
import {
  LIVE_VOTE_PER_MIN,
  RAFFLE_PUBLIC_PER_MIN,
  VOTER_LOGIN_PER_MIN,
} from "../src/lib/event-limits";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3005";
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
  if (opts.jar && opts.jar.size) headers.set("cookie", cookieHeader(opts.jar));
  if (opts.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  const res = await fetch(`${BASE}${path}`, { ...opts, headers });
  if (opts.jar) storeCookies(opts.jar, res);
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text.slice(0, 120) };
  }
  return { res, json };
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function clearLiveLimits() {
  await prisma.rateLimitBucket.deleteMany({
    where: {
      OR: [
        { id: { startsWith: "live-vote-ip:" } },
        { id: { startsWith: "live-results:" } },
        { id: { startsWith: "live-auth:" } },
        { id: { startsWith: "vote:" } },
        { id: { startsWith: "voter-login:" } },
      ],
    },
  });
}

async function main() {
  const results: string[] = [];
  const pass = (m: string) => {
    results.push(`PASS: ${m}`);
    console.log(`PASS: ${m}`);
  };

  assert(VOTER_LOGIN_PER_MIN === 600, `guest code limit ${VOTER_LOGIN_PER_MIN}`);
  assert(LIVE_VOTE_PER_MIN === 900, `live vote limit ${LIVE_VOTE_PER_MIN}`);
  assert(RAFFLE_PUBLIC_PER_MIN === 36_000, `raffle poll limit ${RAFFLE_PUBLIC_PER_MIN}`);
  pass("Rate limits unchanged: guest code 600/min, Live Voting 900/min, raffle polling 36000/min");

  // Clock math: offset cancels a skewed device clock. Remaining uses the deadline.
  {
    const serverNow = Date.parse("2026-12-13T00:00:00.000Z");
    const closesAt = serverNow + 60_000;
    for (const skew of [-60 * 60_000, -5 * 60_000, 0, 5 * 60_000, 60 * 60_000]) {
      const receivedAt = serverNow + skew + 40;
      const sample = clockOffsetMs({
        serverNowMs: serverNow,
        requestStartedPerf: 1000,
        responseReceivedPerf: 1080,
        responseReceivedAtMs: receivedAt,
      });
      const estimated = estimatedServerNowMs(sample, 1080);
      const remaining = remainingUntilDeadlineMs(closesAt, estimated);
      assert(Math.abs(remaining - (60_000 - 40)) <= 1, `skew ${skew} remaining ${remaining}`);
    }
    const sample = clockOffsetMs({
      serverNowMs: serverNow,
      requestStartedPerf: 0,
      responseReceivedPerf: 800,
      responseReceivedAtMs: serverNow + 800,
    });
    const later = estimatedServerNowMs(sample, 800 + 5000);
    assert(
      remainingUntilDeadlineMs(closesAt, later) === 60_000 - 400 - 5000,
      "monotonic elapsed reduces remaining",
    );
    assert(
      wallClockDrifted(sample, serverNow + 800 + 5000 + 10_000, 800 + 5000),
      "clock jump is detected",
    );
    pass("Clock offset cancels +/-5 min and +/-1 hour skew; RTT and drift are applied");
  }

  for (const tz of ["UTC", "Asia/Bangkok", "America/New_York", "Pacific/Auckland"]) {
    const previous = process.env.TZ;
    process.env.TZ = tz;
    const closesAt = Date.parse("2026-12-13T01:00:00.000Z");
    const serverNow = Date.parse("2026-12-13T00:59:10.000Z");
    assert(remainingUntilDeadlineMs(closesAt, serverNow) === 50_000, `tz ${tz}`);
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
  pass("Timezone ids do not change epoch remaining time");

  await clearLiveLimits();
  const org: Jar = new Map();
  const login = await req("/api/auth/staff/login", {
    method: "POST",
    jar: org,
    body: JSON.stringify({
      username: process.env.ORGANIZER_USERNAME,
      password: process.env.ORGANIZER_PASSWORD,
    }),
  });
  assert(login.res.ok, "organizer login");

  const stamp = Date.now();
  const created = await req("/api/organizer/live-voting", {
    method: "POST",
    jar: org,
    body: JSON.stringify({
      title: `Accuracy ${stamp}`,
      durationSeconds: 40,
      choices: Array.from({ length: 12 }, (_, i) => `Choice ${i + 1}`),
    }),
  });
  assert(created.res.ok, `create ${JSON.stringify(created.json)}`);
  const poll = created.json.poll as {
    id: string;
    publicId: string;
    choices: { id: string; label: string }[];
  };
  const started = await req(`/api/organizer/live-voting/${poll.id}/start`, {
    method: "POST",
    jar: org,
  });
  assert(started.res.ok, "start");
  const closesAt = new Date((started.json.poll as { closesAt: string }).closesAt).getTime();
  const opensAt = new Date((started.json.poll as { opensAt: string }).opensAt).getTime();
  assert(closesAt - opensAt === 40_000, `server deadline ${closesAt - opensAt}`);
  pass("Start stores server opensAt and closesAt 40s apart");

  const devices = 40;
  const jars: Jar[] = [];
  const statuses: number[] = [];
  await Promise.all(
    Array.from({ length: devices }, async (_, i) => {
      const jar: Jar = new Map();
      jars[i] = jar;
      await req(`/api/live-voting/${poll.publicId}/auth`, { jar });
      const choice = poll.choices[i % poll.choices.length];
      const voted = await req(`/api/live-voting/${poll.publicId}/vote`, {
        method: "POST",
        jar,
        body: JSON.stringify({ choiceId: choice.id }),
      });
      statuses[i] = voted.res.status;
    }),
  );
  assert(statuses.every((s) => s === 200), `concurrent statuses ${statuses.join(",")}`);
  const retry = await req(`/api/live-voting/${poll.publicId}/vote`, {
    method: "POST",
    jar: jars[0],
    body: JSON.stringify({ choiceId: poll.choices[1].id }),
  });
  assert(retry.res.status === 409, `retry ${retry.res.status}`);

  const dbCount = await prisma.livePollVote.count({ where: { pollId: poll.id } });
  const pub = await req(`/api/live-voting/${poll.publicId}`);
  const orgView = await req(`/api/organizer/live-voting/${poll.id}`, { jar: org });
  const pubChoices = pub.json.choices as { id: string; votes: number }[];
  const orgChoices = (orgView.json.poll as { choices: { id: string; votes: number }[]; totalVotes: number }).choices;
  const last = poll.choices[poll.choices.length - 1];
  const lastDb = await prisma.livePollVote.count({ where: { pollId: poll.id, choiceId: last.id } });
  assert(dbCount === devices, `db ${dbCount}`);
  assert(pub.json.totalVotes === dbCount, "public total matches db");
  assert((orgView.json.poll as { totalVotes: number }).totalVotes === dbCount, "organizer total matches db");
  assert(pubChoices.reduce((s, c) => s + c.votes, 0) === dbCount, "public choice sum");
  assert(orgChoices.reduce((s, c) => s + c.votes, 0) === dbCount, "organizer choice sum");
  assert(pubChoices.find((c) => c.id === last.id)?.votes === lastDb, "last choice attribution");
  pass("40 concurrent live votes: API, organizer, public snapshot, and DB agree; retry did not add a vote");

  // Close race
  const createdRace = await req("/api/organizer/live-voting", {
    method: "POST",
    jar: org,
    body: JSON.stringify({ title: `Race ${stamp}`, durationSeconds: 60, choices: ["A", "B", "C"] }),
  });
  const racePoll = createdRace.json.poll as { id: string; publicId: string; choices: { id: string }[] };
  await req(`/api/organizer/live-voting/${racePoll.id}/start`, { method: "POST", jar: org });
  const raceJars: Jar[] = [];
  for (let i = 0; i < 50; i++) {
    const jar: Jar = new Map();
    await req(`/api/live-voting/${racePoll.publicId}/auth`, { jar });
    raceJars.push(jar);
  }
  const votePromises = raceJars.map((jar) =>
    req(`/api/live-voting/${racePoll.publicId}/vote`, {
      method: "POST",
      jar,
      body: JSON.stringify({ choiceId: racePoll.choices[2].id }),
    }),
  );
  const closePromise = req(`/api/organizer/live-voting/${racePoll.id}/close`, { method: "POST", jar: org });
  const [closed, ...voteResults] = await Promise.all([closePromise, ...votePromises]);
  assert(closed.res.ok, "close race close");
  const closedAt = new Date((closed.json.poll as { closesAt: string }).closesAt).getTime();
  const raceVotes = await prisma.livePollVote.findMany({
    where: { pollId: racePoll.id },
    select: { createdAt: true, choiceId: true },
  });
  const afterClose = raceVotes.filter((v) => v.createdAt.getTime() > closedAt).length;
  const accepted = voteResults.filter((v) => v.res.status === 200).length;
  assert(afterClose === 0, `votes after closesAt: ${afterClose}`);
  assert(raceVotes.length === accepted, `accepted ${accepted} db ${raceVotes.length}`);
  assert(raceVotes.every((v) => v.choiceId === racePoll.choices[2].id), "race votes attributed to chosen id");
  const racePub = await req(`/api/live-voting/${racePoll.publicId}`);
  assert(racePub.json.phase === "closed", "closed phase");
  assert(racePub.json.totalVotes === raceVotes.length, "closed public total");
  pass(`Manual close race: ${accepted} accepted, 0 rows after closesAt, public total matches DB`);

  // Boundary
  const createdBound = await req("/api/organizer/live-voting", {
    method: "POST",
    jar: org,
    body: JSON.stringify({ title: `Bound ${stamp}`, durationSeconds: 5, choices: ["A", "B"] }),
  });
  const bound = createdBound.json.poll as { id: string; publicId: string; choices: { id: string }[] };
  const boundStart = await req(`/api/organizer/live-voting/${bound.id}/start`, { method: "POST", jar: org });
  const boundClose = new Date((boundStart.json.poll as { closesAt: string }).closesAt).getTime();
  const earlyJar: Jar = new Map();
  await req(`/api/live-voting/${bound.publicId}/auth`, { jar: earlyJar });
  const waitBefore = boundClose - Date.now() - 300;
  if (waitBefore > 0) await sleep(waitBefore);
  const before = await req(`/api/live-voting/${bound.publicId}/vote`, {
    method: "POST",
    jar: earlyJar,
    body: JSON.stringify({ choiceId: bound.choices[1].id }),
  });
  assert(before.res.status === 200, `vote before deadline ${before.res.status}`);
  const waitAfter = boundClose - Date.now() + 80;
  if (waitAfter > 0) await sleep(waitAfter);
  const lateJar: Jar = new Map();
  await req(`/api/live-voting/${bound.publicId}/auth`, { jar: lateJar });
  const after = await req(`/api/live-voting/${bound.publicId}/vote`, {
    method: "POST",
    jar: lateJar,
    body: JSON.stringify({ choiceId: bound.choices[0].id }),
  });
  assert(after.res.status === 403, `vote after deadline ${after.res.status}`);
  const boundDb = await prisma.livePollVote.count({ where: { pollId: bound.id } });
  assert(boundDb === 1, `boundary db ${boundDb}`);
  pass("Vote just before the deadline is accepted; vote after the deadline is rejected");

  // Second poll does not inherit votes
  const createdNext = await req("/api/organizer/live-voting", {
    method: "POST",
    jar: org,
    body: JSON.stringify({ title: `Next ${stamp}`, durationSeconds: 20, choices: ["A", "B"] }),
  });
  const nextPoll = createdNext.json.poll as { id: string; publicId: string; totalVotes?: number };
  await req(`/api/organizer/live-voting/${nextPoll.id}/start`, { method: "POST", jar: org });
  const nextSnap = await req(`/api/live-voting/${nextPoll.publicId}`);
  assert(nextSnap.json.totalVotes === 0, "new poll starts at zero");
  const nextDb = await prisma.livePollVote.count({ where: { pollId: nextPoll.id } });
  assert(nextDb === 0, "new poll has no carried votes");
  pass("A new poll does not carry votes from the previous poll");

  // Talent close race, only when the feature flag is on for this server.
  const flag = await req("/api/organizer/voting", { jar: org });
  if (flag.json.featureEnabled === true || flag.json.enabled === true) {
    await req("/api/organizer/voting", {
      method: "PATCH",
      jar: org,
      body: JSON.stringify({ visibility: "REVEALED", state: "OPEN" }),
    });
    const group = await prisma.talentGroup.findFirst({ where: { status: "APPROVED" }, select: { id: true } });
    assert(group, "approved talent group");
    const voters = await prisma.attendee.findMany({
      where: { status: "ISSUED", checkedInAt: { not: null }, audienceVotes: { none: {} } },
      select: { ticketToken: true },
      take: 24,
    });
    assert(voters.length >= 12, `unused talent voters ${voters.length}`);
    const talentJars: Jar[] = [];
    for (const voter of voters) {
      const jar: Jar = new Map();
      const logged = await req("/api/auth/voter/login", {
        method: "POST",
        jar,
        body: JSON.stringify({ guestCode: voter.ticketToken }),
      });
      if (logged.res.ok) talentJars.push(jar);
    }
    const beforeVotes = await prisma.audienceVote.count();
    const talentVotes = Promise.all(
      talentJars.map((jar) =>
        req("/api/vote", { method: "POST", jar, body: JSON.stringify({ groupId: group.id }) }),
      ),
    );
    const talentClose = req("/api/organizer/voting", {
      method: "PATCH",
      jar: org,
      body: JSON.stringify({ state: "CLOSED" }),
    }).then((r) => ({ status: r.res.status, at: Date.now() }));
    const [talentResults, talentClosed] = await Promise.all([talentVotes, talentClose]);
    assert(talentClosed.status === 200, "talent close");
    const createdAfter = await prisma.audienceVote.count({
      where: { createdAt: { gt: new Date(talentClosed.at) } },
    });
    const talentAccepted = talentResults.filter((v) => v.res.status === 200).length;
    const talentRejected = talentResults.filter((v) => v.res.status === 403).length;
    const afterVotes = await prisma.audienceVote.count();
    assert(createdAfter === 0, `talent votes after close response: ${createdAfter}`);
    assert(afterVotes - beforeVotes === talentAccepted, "talent accepted count matches new rows");
    const orgVoting = await req("/api/organizer/voting", { jar: org });
    const active = await prisma.audienceVote.count({ where: { voidedAt: null } });
    const sum = ((orgVoting.json.privateResults as { votes: number }[]) || []).reduce((s, r) => s + r.votes, 0);
    assert(orgVoting.json.voteCount === active && sum === active, "talent organizer totals match DB");
    pass(`Talent close race: ${talentAccepted} accepted, ${talentRejected} rejected, 0 rows after close response`);
    await req("/api/organizer/voting", {
      method: "PATCH",
      jar: org,
      body: JSON.stringify({ visibility: "REVEALED", state: "OPEN" }),
    });
  } else {
    console.log("SKIP: Talent Show checks need AUDIENCE_CHOICE_ENABLED=true on the server");
  }

  // 300 simultaneous live votes on one IP, then 300 result reads.
  await clearLiveLimits();
  const big = await req("/api/organizer/live-voting", {
    method: "POST",
    jar: org,
    body: JSON.stringify({
      title: `Load ${stamp}`,
      durationSeconds: 90,
      choices: Array.from({ length: 50 }, (_, i) => `C${i + 1}`),
    }),
  });
  const bigPoll = big.json.poll as { id: string; publicId: string; choices: { id: string }[] };
  await req(`/api/organizer/live-voting/${bigPoll.id}/start`, { method: "POST", jar: org });
  const loadStatuses: number[] = [];
  await Promise.all(
    Array.from({ length: 300 }, async (_, i) => {
      const jar: Jar = new Map();
      await req(`/api/live-voting/${bigPoll.publicId}/auth`, { jar });
      const voted = await req(`/api/live-voting/${bigPoll.publicId}/vote`, {
        method: "POST",
        jar,
        body: JSON.stringify({ choiceId: bigPoll.choices[i % bigPoll.choices.length].id }),
      });
      loadStatuses.push(voted.res.status);
    }),
  );
  const loadAccepted = loadStatuses.filter((s) => s === 200).length;
  const loadDb = await prisma.livePollVote.count({ where: { pollId: bigPoll.id } });
  const reads = await Promise.all(
    Array.from({ length: 300 }, () => req(`/api/live-voting/${bigPoll.publicId}`)),
  );
  const readOk = reads.filter((r) => r.res.ok).length;
  const readTotals = new Set(reads.filter((r) => r.res.ok).map((r) => r.json.totalVotes));
  const loadOrg = await req(`/api/organizer/live-voting/${bigPoll.id}`, { jar: org });
  const choiceRows = await prisma.livePollVote.groupBy({
    by: ["choiceId"],
    where: { pollId: bigPoll.id },
    _count: { _all: true },
  });
  const attributed = choiceRows.reduce((s, r) => s + r._count._all, 0);
  console.log(
    JSON.stringify({
      load: {
        accepted: loadAccepted,
        other: loadStatuses.filter((s) => s !== 200),
        db: loadDb,
        organizer: (loadOrg.json.poll as { totalVotes: number }).totalVotes,
        readOk,
        readTotals: [...readTotals],
        attributed,
        choicesUsed: choiceRows.length,
      },
    }),
  );
  assert(loadAccepted === 300, `300 accepted, got ${loadAccepted}`);
  assert(loadDb === 300 && attributed === 300, "300 db rows attributed");
  assert((loadOrg.json.poll as { totalVotes: number }).totalVotes === 300, "organizer 300");
  assert(readOk === 300, `300 readers ok, got ${readOk}`);
  assert(readTotals.size === 1 && readTotals.has(300), "all readers saw 300");
  assert(choiceRows.length === 50, `all 50 choices received votes, got ${choiceRows.length}`);
  pass("300 guests on one IP: 300 accepted votes, DB, organizer, and 300 readers agree");

  await req(`/api/organizer/live-voting/${bigPoll.id}/close`, { method: "POST", jar: org });
  console.log(results.join("\n"));
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

/**
 * Live Voting acceptance checks (code-free venue QR voting).
 * Usage: BASE_URL=http://127.0.0.1:3000 npx tsx scripts/test-live-voting.ts
 */

import {
  appBaseUrl,
  liveProjectorUrl,
  liveVotePath,
  liveVoteUrl,
  normalizeAppBaseUrl,
} from "../src/lib/live-voting";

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
        { id: { startsWith: "live-vote-ip:" } },
        { id: { startsWith: "live-voter-login:" } },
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

  // Unit: scheme-less APP_BASE_URL must not become a relative path (doubled host).
  {
    const prev = process.env.APP_BASE_URL;
    try {
      process.env.APP_BASE_URL = "united-in-joy.apps.grok.bot";
      assert(
        normalizeAppBaseUrl("united-in-joy.apps.grok.bot") ===
          "https://united-in-joy.apps.grok.bot",
        "normalize scheme-less host → https",
      );
      assert(appBaseUrl() === "https://united-in-joy.apps.grok.bot", "appBaseUrl reads env");
      const vote = liveVoteUrl("lv_testPoll");
      const proj = liveProjectorUrl("lv_testPoll");
      assert(
        vote === "https://united-in-joy.apps.grok.bot/live-vote/lv_testPoll",
        `voteUrl absolute: ${vote}`,
      );
      assert(
        proj === "https://united-in-joy.apps.grok.bot/live-vote/lv_testPoll/projector",
        `projectorUrl absolute: ${proj}`,
      );
      assert(!vote.includes(".bot/united-in-joy"), "voteUrl must not double the host");
      assert(
        liveVotePath("lv_testPoll") === "/live-vote/lv_testPoll",
        "path-only guest link",
      );
      assert(
        normalizeAppBaseUrl("https://example.com/") === "https://example.com",
        "keeps existing scheme",
      );
      assert(
        normalizeAppBaseUrl("127.0.0.1:3000") === "http://127.0.0.1:3000",
        "local scheme-less → http",
      );
      pass("Scheme-less APP_BASE_URL normalized (no doubled host)");
    } finally {
      if (prev === undefined) delete process.env.APP_BASE_URL;
      else process.env.APP_BASE_URL = prev;
    }
  }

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
    pass("Non-organizer cannot change polls");
  }

  // Create + edit draft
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
  };
  assert(poll.durationSeconds === 90, "Duration 90s");
  pass("Create draft poll with 1:30 duration");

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
  pass("Add/rename/delete choices in draft");

  {
    const { res, json } = await req(`/api/live-voting/${poll.publicId}`);
    assert(res.ok && json.phase === "waiting", "Public waiting before start");
    pass("QR/public page shows waiting before start");
  }

  {
    // Mistaken links that used the internal cuid must not 404.
    const { res, json } = await req(`/api/live-voting/${poll.id}`);
    assert(
      res.ok && json.publicId === poll.publicId && json.phase === "waiting",
      "Public API resolves internal id slug",
    );
    pass("Guest API accepts internal id as well as publicId");
  }

  // Start voting
  const { res: startRes, json: startJson } = await req(
    `/api/organizer/live-voting/${poll.id}/start`,
    { method: "POST", jar: orgJar },
  );
  assert(startRes.ok, `Start: ${JSON.stringify(startJson)}`);
  poll = startJson.poll as typeof poll;
  const choiceA = (startJson.poll as { choices: { id: string }[] }).choices[0];
  const choiceB = (startJson.poll as { choices: { id: string }[] }).choices[1];
  assert(poll.phase === "open", "Phase open");
  pass("Start voting");

  // Staff cannot close
  {
    const { res } = await req(`/api/organizer/live-voting/${poll.id}/close`, {
      method: "POST",
      jar: staffJar,
    });
    assert(res.status === 403, "Staff cannot close");
    pass("Staff cannot close poll");
  }

  // Vote without the auth handshake must not mint a cookie or count.
  {
    const stranger: Jar = new Map();
    const { res, json } = await req(`/api/live-voting/${poll.publicId}/vote`, {
      method: "POST",
      jar: stranger,
      body: JSON.stringify({ choiceId: choiceA.id }),
    });
    assert(res.status === 401, `Vote without device cookie: ${JSON.stringify(json)}`);
    pass("Vote without device cookie is rejected");
  }

  // --- Code-free device vote ---
  const deviceA: Jar = new Map();
  {
    // Ensure device cookie via auth GET
    const { res: meRes, json: me } = await req(`/api/live-voting/${poll.publicId}/auth`, {
      jar: deviceA,
    });
    assert(meRes.ok && me.ready === true, `Device ready: ${JSON.stringify(me)}`);
    assert(me.myVote == null, "No vote yet");
    assert(!("guestCode" in me), "No guest-code fields");
    pass("Device cookie issued without Private Guest Code");
  }

  {
    const { res, json } = await req(`/api/live-voting/${poll.publicId}/vote`, {
      method: "POST",
      jar: deviceA,
      body: JSON.stringify({ choiceId: choiceA.id }),
    });
    assert(res.ok, `Code-free vote: ${JSON.stringify(json)}`);
    assert(json.message === "Your vote has been counted.", "Counted message");
    pass("Code-free vote works");
  }

  // Same device cannot vote twice
  {
    const { res } = await req(`/api/live-voting/${poll.publicId}/vote`, {
      method: "POST",
      jar: deviceA,
      body: JSON.stringify({ choiceId: choiceB.id }),
    });
    assert(res.status === 409, "Same device duplicate rejected");
    pass("Same device cannot vote twice (refresh path)");
  }

  // Simultaneous submissions same device cookie
  {
    const [a, b] = await Promise.all([
      req(`/api/live-voting/${poll.publicId}/vote`, {
        method: "POST",
        jar: deviceA,
        body: JSON.stringify({ choiceId: choiceB.id }),
      }),
      req(`/api/live-voting/${poll.publicId}/vote`, {
        method: "POST",
        jar: deviceA,
        body: JSON.stringify({ choiceId: choiceA.id }),
      }),
    ]);
    assert(
      [a.res.status, b.res.status].every((s) => s === 409),
      `Simultaneous same-device rejected: ${a.res.status}/${b.res.status}`,
    );
    pass("Simultaneous submissions from same device rejected");
  }

  // Second device can still vote (anonymous limitation)
  const deviceB: Jar = new Map();
  {
    await req(`/api/live-voting/${poll.publicId}/auth`, { jar: deviceB });
    const { res } = await req(`/api/live-voting/${poll.publicId}/vote`, {
      method: "POST",
      jar: deviceB,
      body: JSON.stringify({ choiceId: choiceB.id }),
    });
    assert(res.ok, "Second anonymous device can vote");
    pass("Different device without session can vote (documented limitation)");
  }

  // Projector aggregates only
  {
    const { res, json } = await req(`/api/live-voting/${poll.publicId}`);
    assert(res.ok, "Projector snapshot");
    const blob = JSON.stringify(json);
    assert(!blob.includes("deviceToken"), "No device token in public snapshot");
    assert(!blob.includes("voterId"), "No voterId in public snapshot");
    const choices = json.choices as { votes: number }[];
    assert(choices.reduce((s, c) => s + c.votes, 0) >= 2, "Tallies updated");
    pass("Projector shows aggregate counts only");
  }

  // --- Verified session: one vote across devices ---
  {
    const { res: regRes, json: reg } = await req("/api/register", {
      method: "POST",
      body: JSON.stringify({
        managerName: `Verified ${stamp}`,
        phone: `95${String(stamp).slice(-8)}`,
        email: `verified.${stamp}@example.com`,
        attendees: [{ fullName: `Verified ${stamp}` }],
        confirmNewPerson: true,
        idempotencyKey: `live-verified-${stamp}`,
      }),
    });
    assert(regRes.ok, `Register verified: ${JSON.stringify(reg)}`);
    const token = (reg.attendees as { ticketToken: string }[])[0].ticketToken;
    await req("/api/checkin", {
      method: "POST",
      jar: orgJar,
      body: JSON.stringify({ token, method: "manual" }),
    });

    // Voter login is gated by Audience Choice reveal when that feature is enabled.
    // When Audience Choice is feature-disabled, login still works for Live Voting.
    {
      const { json: ac } = await req("/api/organizer/voting", { jar: orgJar });
      if (ac.featureEnabled === true || ac.enabled === true) {
        await req("/api/organizer/voting", {
          method: "PATCH",
          jar: orgJar,
          body: JSON.stringify({ visibility: "REVEALED", state: "OPEN" }),
        });
      }
    }

    const phone1: Jar = new Map();
    const phone2: Jar = new Map();
    {
      const { res } = await req("/api/auth/voter/login", {
        method: "POST",
        jar: phone1,
        body: JSON.stringify({ guestCode: token }),
      });
      assert(res.ok, "Verified login phone1");
    }
    {
      const { res } = await req("/api/auth/voter/login", {
        method: "POST",
        jar: phone2,
        body: JSON.stringify({ guestCode: token }),
      });
      assert(res.ok, "Verified login phone2");
    }

    // Fresh poll for verified cross-device test
    const { json: vCreate } = await req("/api/organizer/live-voting", {
      method: "POST",
      jar: orgJar,
      body: JSON.stringify({
        title: `Verified Round ${stamp}`,
        durationSeconds: 60,
        choices: ["V1", "V2"],
      }),
    });
    const vPoll = vCreate.poll as {
      id: string;
      publicId: string;
      choices: { id: string }[];
    };
    await req(`/api/organizer/live-voting/${vPoll.id}/start`, {
      method: "POST",
      jar: orgJar,
    });

    await req(`/api/live-voting/${vPoll.publicId}/auth`, { jar: phone1 });
    await req(`/api/live-voting/${vPoll.publicId}/auth`, { jar: phone2 });
    const { res: v1 } = await req(`/api/live-voting/${vPoll.publicId}/vote`, {
      method: "POST",
      jar: phone1,
      body: JSON.stringify({ choiceId: vPoll.choices[0].id }),
    });
    assert(v1.ok, "Verified phone1 vote");

    const { res: v2, json: v2j } = await req(`/api/live-voting/${vPoll.publicId}/vote`, {
      method: "POST",
      jar: phone2,
      body: JSON.stringify({ choiceId: vPoll.choices[1].id }),
    });
    assert(
      v2.status === 409,
      `Verified phone2 blocked: ${v2.status} ${JSON.stringify(v2j)}`,
    );
    pass("Verified-session guest limited to one vote across devices");

    await req(`/api/organizer/live-voting/${vPoll.id}/close`, {
      method: "POST",
      jar: orgJar,
    });
  }

  // Early close + late vote
  {
    const { res, json } = await req(`/api/organizer/live-voting/${poll.id}/close`, {
      method: "POST",
      jar: orgJar,
    });
    assert(res.ok && (json.poll as { phase: string }).phase === "closed", "Early close");
    pass("Manual early close");

    const lateJar: Jar = new Map();
    await req(`/api/live-voting/${poll.publicId}/auth`, { jar: lateJar });
    const { res: lateRes } = await req(`/api/live-voting/${poll.publicId}/vote`, {
      method: "POST",
      jar: lateJar,
      body: JSON.stringify({ choiceId: choiceA.id }),
    });
    assert(lateRes.status === 403, "Late vote rejected");
    pass("Late votes rejected after close");
  }

  // Auto-close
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
    const short = shortCreate.poll as {
      id: string;
      publicId: string;
      choices: { id: string }[];
    };
    const { json: started } = await req(`/api/organizer/live-voting/${short.id}/start`, {
      method: "POST",
      jar: orgJar,
    });
    const closesAt = new Date(
      (started.poll as { closesAt: string }).closesAt,
    ).getTime();
    await sleep(Math.max(0, closesAt - Date.now() + 400));
    const autoJar: Jar = new Map();
    await req(`/api/live-voting/${short.publicId}/auth`, { jar: autoJar });
    const { json: after } = await req(`/api/live-voting/${short.publicId}`);
    assert(after.phase === "closed", `Auto-closed phase=${after.phase}`);
    const { res: lateRes } = await req(`/api/live-voting/${short.publicId}/vote`, {
      method: "POST",
      jar: autoJar,
      body: JSON.stringify({
        choiceId: (started.poll as { choices: { id: string }[] }).choices[0].id,
      }),
    });
    assert(lateRes.status === 403, "Vote after auto-close rejected");
    pass("Automatic close at zero rejects late votes");
  }

  // Tie / no-votes
  {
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
    const t1: Jar = new Map();
    const t2: Jar = new Map();
    await req(`/api/live-voting/${tiePoll.publicId}/auth`, { jar: t1 });
    await req(`/api/live-voting/${tiePoll.publicId}/auth`, { jar: t2 });
    await req(`/api/live-voting/${tiePoll.publicId}/vote`, {
      method: "POST",
      jar: t1,
      body: JSON.stringify({ choiceId: tiePoll.choices[0].id }),
    });
    await req(`/api/live-voting/${tiePoll.publicId}/vote`, {
      method: "POST",
      jar: t2,
      body: JSON.stringify({ choiceId: tiePoll.choices[1].id }),
    });
    await req(`/api/organizer/live-voting/${tiePoll.id}/close`, {
      method: "POST",
      jar: orgJar,
    });
    const { json: tieSnap } = await req(`/api/live-voting/${tiePoll.publicId}`);
    assert((tieSnap.result as { kind: string }).kind === "tie", "Tie result");
    pass("Tie result highlighted");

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

  // Duplicate poll
  {
    const { res, json } = await req(`/api/organizer/live-voting/${poll.id}/duplicate`, {
      method: "POST",
      jar: orgJar,
    });
    assert(res.ok, `Duplicate: ${JSON.stringify(json)}`);
    const dup = json.poll as { phase: string; totalVotes: number };
    assert(dup.phase === "draft" && dup.totalVotes === 0, "Fresh duplicate");
    pass("Duplicate poll for new round");
  }

  console.log(results.join("\n"));
  console.log(`\nAll ${results.length} live voting checks passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

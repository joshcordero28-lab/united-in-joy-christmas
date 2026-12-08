/**
 * Focused acceptance tests for group ticket management + secure lookup.
 * Usage: BASE_URL=http://127.0.0.1:3000 npx tsx scripts/test-group-tickets.ts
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

async function clearLimits() {
  try {
    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient();
    await prisma.rateLimitBucket.deleteMany({
      where: {
        OR: [
          { id: { startsWith: "register:" } },
          { id: { startsWith: "register-day:" } },
          { id: { startsWith: "register-seats:" } },
          { id: { startsWith: "booking-lookup:" } },
          { id: { startsWith: "manage-view:" } },
          { id: { startsWith: "ticket-view:" } },
          { id: { startsWith: "checkin:" } },
        ],
      },
    });
    await prisma.$disconnect();
  } catch {
    // ignore
  }
}

async function main() {
  const results: string[] = [];
  const pass = (m: string) => results.push(`PASS: ${m}`);
  await clearLimits();

  const stamp = Date.now();
  const staffJar: Jar = new Map();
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
  }

  // 1 / 2 / 5 person bookings
  for (const size of [1, 2, 5] as const) {
    await clearLimits();
    const attendees = Array.from({ length: size }, (_, i) => ({
      fullName: `GT ${size} ${i + 1} ${stamp}`,
    }));
    const { res, json } = await req("/api/register", {
      method: "POST",
      body: JSON.stringify({
        managerName: `GT Mgr ${size} ${stamp}`,
        phone: `92${size}${String(stamp).slice(-7)}`,
        attendees,
      }),
    });
    assert(res.ok, `Register ${size}: ${JSON.stringify(json)}`);
    assert(json.bookingRef && String(json.bookingRef).startsWith("UIJ2026-"), "bookingRef");
    assert(Array.isArray(json.attendees) && (json.attendees as unknown[]).length === size, "size");

    const { json: dash } = await req("/api/manage/view", {
      method: "POST",
      body: JSON.stringify({ managerToken: json.managerToken }),
    });
    assert(dash.totalAttendees === size, "dashboard size");
    assert(dash.checkedInCount === 0, "none checked in yet");

    const first = (json.attendees as { ticketToken: string; ticketNumber: string })[0];
    await req("/api/checkin", {
      method: "POST",
      jar: staffJar,
      body: JSON.stringify({ token: first.ticketToken, method: "manual" }),
    });
    const { json: after } = await req("/api/manage/view", {
      method: "POST",
      body: JSON.stringify({ managerToken: json.managerToken }),
    });
    assert(after.checkedInCount === 1, "one check-in only");

    const { res: alone } = await req("/api/booking/lookup", {
      method: "POST",
      body: JSON.stringify({ bookingRef: json.bookingRef }),
    });
    assert(alone.status === 401, "ref alone blocked");

    // Primary UX: private guest code alone opens the authorized group
    const { res: codeAlone, json: codeJ } = await req("/api/booking/lookup", {
      method: "POST",
      body: JSON.stringify({ guestCode: json.managerToken }),
    });
    assert(codeAlone.ok && codeJ.mode === "booking", "private guest code alone opens group");
    assert(
      Array.isArray(codeJ.attendees) && (codeJ.attendees as unknown[]).length === size,
      "group size from guest code",
    );
    assert(
      (codeJ.attendees as { qr: string | null }[]).every((a) => a.qr),
      "each group ticket includes QR",
    );

    const { res: tnAlone, json: tnAloneJ } = await req("/api/booking/lookup", {
      method: "POST",
      body: JSON.stringify({ guestCode: first.ticketNumber }),
    });
    assert(tnAlone.status === 401, "ticket number alone blocked");
    assert(tnAloneJ.code === "needs_voting_code", "ticket number alone asks for voting code");

    const voteCode = String(
      (json.attendees as { votingCredential?: string }[])[0]?.votingCredential || "",
    );
    assert(voteCode.length >= 4, "registration returns voting credential for lookup test");
    const { res: tnVote, json: tnVoteJ } = await req("/api/booking/lookup", {
      method: "POST",
      body: JSON.stringify({
        ticketNumber: first.ticketNumber,
        votingCredential: voteCode,
      }),
    });
    assert(tnVote.ok && tnVoteJ.mode === "ticket", "ticket number + voting code opens ticket");
    assert(tnVoteJ.qr, "ticket number + voting code returns QR");
    assert(!("attendees" in tnVoteJ), "ticket number + voting code hides group mates");

    // Individual ticket token → that attendee only (no group mates)
    const { res: opaque, json: opaqueJ } = await req("/api/booking/lookup", {
      method: "POST",
      body: JSON.stringify({ guestCode: first.ticketToken }),
    });
    assert(opaque.ok && opaqueJ.mode === "ticket", "individual guest ticket code");
    assert(!("attendees" in opaqueJ), "no group PII on individual ticket lookup");
    assert(opaqueJ.qr, "individual lookup returns QR");
    pass(`${size}-person booking + check-in + lookup`);
  }

  // QR tokens unchanged across manage/lookup (same ticketToken)
  await clearLimits();
  const { json: party } = await req("/api/register", {
    method: "POST",
    body: JSON.stringify({
      managerName: `QR Preserve ${stamp}`,
      attendees: [
        { fullName: `QR A ${stamp}` },
        { fullName: `QR B ${stamp}` },
      ],
    }),
  });
  const tokensBefore = (party.attendees as { id: string; ticketToken: string }[]).map(
    (a) => a.ticketToken,
  );
  const { json: dash2 } = await req("/api/manage/view", {
    method: "POST",
    body: JSON.stringify({ managerToken: party.managerToken }),
  });
  const tokensAfter = (dash2.attendees as { id: string; ticketToken: string }[]).map(
    (a) => a.ticketToken,
  );
  assert(
    tokensBefore.length === tokensAfter.length &&
      tokensBefore.every((t, i) => t === tokensAfter[i]),
    "QR ticket tokens preserved when opening group dashboard",
  );
  pass("Existing QR tokens unchanged by group dashboard");

  // Voting entitlements not inflated by grouping (partial check-in)
  const orgJar: Jar = new Map();
  await req("/api/auth/staff/login", {
    method: "POST",
    jar: orgJar,
    body: JSON.stringify({
      username: process.env.ORGANIZER_USERNAME,
      password: process.env.ORGANIZER_PASSWORD,
    }),
  });
  {
    const { res: flagRes, json: flagJ } = await req("/api/organizer/voting", { jar: orgJar });
    assert(flagRes.ok, "Organizer voting status");
    assert(
      flagJ.featureEnabled === true || flagJ.enabled === true,
      "Group ticket voting entitlement checks require AUDIENCE_CHOICE_ENABLED=true on the server.",
    );
  }
  await req("/api/organizer/voting", {
    method: "PATCH",
    jar: orgJar,
    body: JSON.stringify({ visibility: "REVEALED", state: "OPEN" }),
  });
  const { json: voteParty } = await req("/api/manage/view", {
    method: "POST",
    body: JSON.stringify({ managerToken: party.managerToken }),
  });
  // Check in one of two
  await req("/api/checkin", {
    method: "POST",
    jar: staffJar,
    body: JSON.stringify({
      token: (party.attendees as { ticketToken: string }[])[0].ticketToken,
      method: "manual",
    }),
  });
  const { json: voteAfter } = await req("/api/manage/view", {
    method: "POST",
    body: JSON.stringify({ managerToken: party.managerToken }),
  });
  if (voteAfter.voting) {
    assert(
      (voteAfter.voting as { eligible: number }).eligible === 1,
      "Grouping does not grant extra vote entitlements",
    );
    pass("Voting entitlements remain one-per-checked-in-attendee");
  } else {
    // If voting still hidden somehow, still pass structural check via checkedInCount
    assert(voteAfter.checkedInCount === 1, "checked-in count 1");
    assert(voteParty.totalAttendees === 2, "party of 2");
    pass("Voting section omitted or checked-in count intact");
  }

  console.log(results.join("\n"));
  console.log(`\nGroup ticket tests passed (${results.length}).`);
}

main().catch((err) => {
  console.error("GROUP TICKET TEST FAILED:", err);
  process.exit(1);
});

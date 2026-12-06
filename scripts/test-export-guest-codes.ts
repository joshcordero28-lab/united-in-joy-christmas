/**
 * Organizer attendees CSV export must include public ticketNumber + Private Guest Codes
 * matching the organizer UI / Find My Ticket helpers.
 * Usage: BASE_URL=http://127.0.0.1:3000 npx tsx scripts/test-export-guest-codes.ts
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

/** Minimal RFC4180-ish CSV parse (handles quoted cells + escaped quotes). */
function parseCsvLine(line: string): string[] {
  const cols: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      cols.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  cols.push(cur);
  return cols;
}

/**
 * Spreadsheet formula-injection escape prefixes dangerous leading chars with `'`.
 * Undo that for assertions against the raw Private Guest Code / token.
 */
function unformulaEscape(value: string): string {
  return /^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value;
}

function parseCsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const lines = text.trim().split(/\r?\n/);
  const headers = parseCsvLine(lines[0]);
  const rows = lines.slice(1).map((line) => {
    const cols = parseCsvLine(line);
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h] = cols[i] ?? "";
    });
    return obj;
  });
  return { headers, rows };
}

async function clearRegisterLimits() {
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient();
  await prisma.rateLimitBucket.deleteMany({
    where: {
      OR: [
        { id: { startsWith: "register:" } },
        { id: { startsWith: "register-day:" } },
        { id: { startsWith: "register-seats:" } },
      ],
    },
  });
  await prisma.$disconnect();
}

async function main() {
  const results: string[] = [];
  const pass = (m: string) => results.push(`PASS: ${m}`);
  const stamp = Date.now().toString().slice(-8);

  // Unauthorized export rejected
  {
    const unauth = await req("/api/organizer/export?type=attendees");
    assert(unauth.res.status === 403 || unauth.res.status === 401, "unauth export blocked");
    pass("Unauthorized export rejected");
  }

  const staffJar: Jar = new Map();
  {
    const s = await req("/api/auth/staff/login", {
      method: "POST",
      jar: staffJar,
      body: JSON.stringify({
        username: process.env.STAFF_USERNAME,
        password: process.env.STAFF_PASSWORD,
      }),
    });
    assert(s.res.ok, `staff login: ${JSON.stringify(s.json)}`);
    const staffExport = await req("/api/organizer/export?type=attendees", { jar: staffJar });
    assert(staffExport.res.status === 403, "staff cannot export attendees CSV");
    pass("Staff role cannot export attendees CSV");
  }

  const orgJar: Jar = new Map();
  {
    const o = await req("/api/auth/staff/login", {
      method: "POST",
      jar: orgJar,
      body: JSON.stringify({
        username: process.env.ORGANIZER_USERNAME,
        password: process.env.ORGANIZER_PASSWORD,
      }),
    });
    assert(o.res.ok, `organizer login: ${JSON.stringify(o.json)}`);
  }

  await clearRegisterLimits();

  // Solo booking
  const soloEmail = `solo-export-${stamp}@example.com`;
  const solo = await req("/api/register", {
    method: "POST",
    body: JSON.stringify({
      managerName: `Solo Export ${stamp}`,
      contactEmail: soloEmail,
      contactPhone: `09${stamp.slice(0, 8)}`,
      attendees: [{ fullName: `Solo Guest ${stamp}`, email: soloEmail, phone: `09${stamp.slice(0, 8)}` }],
      idempotencyKey: `export-solo-${stamp}`,
    }),
  });
  assert(solo.res.ok, `solo register: ${JSON.stringify(solo.json)}`);
  const soloToken = String(
    (solo.json as { ticketToken?: string }).ticketToken ||
      (solo.json.attendees as { ticketToken: string }[])[0].ticketToken,
  );
  const soloNumber = String(
    (solo.json as { ticketNumber?: string }).ticketNumber ||
      (solo.json.attendees as { ticketNumber: string }[])[0].ticketNumber,
  );
  const soloManager = String((solo.json as { managerToken?: string }).managerToken || "");

  // Group booking
  await clearRegisterLimits();
  const groupEmail = `group-export-${stamp}@example.com`;
  const group = await req("/api/register", {
    method: "POST",
    body: JSON.stringify({
      managerName: `Group Export ${stamp}`,
      contactEmail: groupEmail,
      contactPhone: `08${stamp.slice(0, 8)}`,
      attendees: [
        { fullName: `Group Lead ${stamp}`, email: groupEmail, phone: `08${stamp.slice(0, 8)}` },
        {
          fullName: `Group Friend ${stamp}`,
          email: `friend-export-${stamp}@example.com`,
          phone: `07${stamp.slice(0, 8)}`,
        },
      ],
      idempotencyKey: `export-group-${stamp}`,
    }),
  });
  assert(group.res.ok, `group register: ${JSON.stringify(group.json)}`);
  const members = group.json.attendees as {
    ticketToken: string;
    ticketNumber: string;
    fullName: string;
  }[];
  const groupManager = String((group.json as { managerToken?: string }).managerToken || "");
  assert(members.length === 2, "group has 2 attendees");

  // Organizer CSV export
  const csvRes = await req("/api/organizer/export?type=attendees", { jar: orgJar });
  assert(csvRes.res.ok, `export status ${csvRes.res.status}`);
  assert(
    (csvRes.res.headers.get("content-type") || "").includes("text/csv"),
    "content-type text/csv",
  );
  const { headers, rows } = parseCsv(csvRes.text);
  for (const needed of [
    "id",
    "fullName",
    "email",
    "ticketNumber",
    "privateGuestCode",
    "groupPrivateGuestCode",
    "bookingRef",
  ]) {
    assert(headers.includes(needed), `CSV has column ${needed}`);
  }
  pass("CSV includes ticketNumber + privateGuestCode columns");

  const soloRow = rows.find((r) => r.fullName === `Solo Guest ${stamp}`);
  assert(soloRow, "solo row in CSV");
  assert(soloRow!.ticketNumber === soloNumber, "solo ticketNumber matches registration");
  assert(
    unformulaEscape(soloRow!.privateGuestCode) === soloToken,
    "solo privateGuestCode === ticketToken",
  );
  assert(
    unformulaEscape(soloRow!.groupPrivateGuestCode) === soloManager,
    "solo groupPrivateGuestCode === managerToken",
  );
  assert(soloRow!.id !== soloNumber, "CSV id is not the public ticket number");
  pass("Solo booking CSV matches UI Private Guest Code + ticket number");

  const leadRow = rows.find((r) => r.fullName === `Group Lead ${stamp}`);
  const friendRow = rows.find((r) => r.fullName === `Group Friend ${stamp}`);
  assert(leadRow && friendRow, "group rows in CSV");
  assert(leadRow!.ticketNumber === members[0].ticketNumber, "lead ticketNumber");
  assert(friendRow!.ticketNumber === members[1].ticketNumber, "friend ticketNumber");
  assert(
    unformulaEscape(leadRow!.privateGuestCode) === members[0].ticketToken,
    "lead privateGuestCode",
  );
  assert(
    unformulaEscape(friendRow!.privateGuestCode) === members[1].ticketToken,
    "friend privateGuestCode",
  );
  assert(
    unformulaEscape(leadRow!.groupPrivateGuestCode) === groupManager &&
      unformulaEscape(friendRow!.groupPrivateGuestCode) === groupManager,
    "group private codes share managerToken",
  );
  assert(
    unformulaEscape(leadRow!.privateGuestCode) !==
      unformulaEscape(friendRow!.privateGuestCode),
    "individual codes differ within group",
  );
  pass("Group booking CSV matches per-guest + shared group Private Guest Codes");

  // Find My Ticket: individual private code from CSV works
  {
    const code = unformulaEscape(soloRow!.privateGuestCode);
    const find = await req("/api/booking/lookup", {
      method: "POST",
      body: JSON.stringify({ guestCode: code }),
    });
    assert(find.res.ok, `find via solo CSV code: ${JSON.stringify(find.json)}`);
    const findAttendees = find.json.attendees as { ticketNumber?: string }[] | undefined;
    const findTicket =
      (find.json as { ticketNumber?: string }).ticketNumber || findAttendees?.[0]?.ticketNumber;
    assert(findTicket === soloNumber, "Find My Ticket returns same ticket number");
    pass("CSV Private Guest Code works in Find My Ticket (solo)");
  }

  // Find My Ticket: group private code from CSV opens booking
  {
    const code = unformulaEscape(leadRow!.groupPrivateGuestCode);
    const find = await req("/api/booking/lookup", {
      method: "POST",
      body: JSON.stringify({ guestCode: code }),
    });
    assert(find.res.ok && find.json.mode === "booking", "group code opens booking");
    const found = find.json.attendees as { ticketNumber: string }[];
    assert(found.length === 2, "group lookup returns both guests");
    pass("CSV Group Private Guest Code works in Find My Ticket");
  }

  // Organizer UI list reveals the same codes
  {
    const list = await req(
      `/api/organizer/attendees?q=${encodeURIComponent(`Solo Guest ${stamp}`)}`,
      { jar: orgJar },
    );
    assert(list.res.ok, "organizer list ok");
    const att = (
      list.json.attendees as {
        fullName: string;
        privateGuestCode: string;
        ticketNumber: string;
      }[]
    ).find((a) => a.fullName === `Solo Guest ${stamp}`);
    assert(att, "solo in organizer list");
    assert(
      att!.privateGuestCode === unformulaEscape(soloRow!.privateGuestCode),
      "UI privateGuestCode matches CSV",
    );
    assert(att!.ticketNumber === soloRow!.ticketNumber, "UI ticketNumber matches CSV");
    pass("Organizer UI list codes match CSV export");
  }

  console.log(results.join("\n"));
  console.log("ALL PASSED");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

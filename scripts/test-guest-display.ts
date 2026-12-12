/**
 * Display-only public guest maximum, plus a check that registration still
 * enforces the real event capacity.
 *
 * Usage: npx tsx scripts/test-guest-display.ts
 * Optional: BASE_URL=http://127.0.0.1:3000 to also check the public guests API.
 */
import { prisma } from "../src/lib/db";
import {
  assertRegistrationFitsCapacity,
  getCapacitySnapshot,
  getEventCapacity,
} from "../src/lib/capacity";
import { EVENT_GUEST_CAPACITY } from "../src/lib/event-limits";
import {
  DISPLAY_GUEST_CAPACITY,
  publicDisplayGuestCapacity,
  publicGuestDisplay,
} from "../src/lib/guest-display";

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}

async function main() {
  assert(EVENT_GUEST_CAPACITY === 300, "registration capacity constant must stay 300");
  assert(DISPLAY_GUEST_CAPACITY === 120, "display maximum default must be 120");
  assert(
    publicDisplayGuestCapacity() === 120 || Boolean(process.env.DISPLAY_GUEST_CAPACITY),
    "display maximum should default to 120",
  );

  const shown = publicGuestDisplay({
    count: 115,
    capacity: 300,
    remaining: 185,
    full: false,
  });
  assert(shown.capacity === publicDisplayGuestCapacity(), "public maximum must be the display value");
  assert(shown.remaining === Math.max(0, shown.capacity - 115), "remaining must derive from the display maximum");
  assert(shown.count === 115, "registered count must stay the real count");
  assert(shown.full === false, "display mapping must not mark the event full early");

  const overDisplay = publicGuestDisplay({
    count: shown.capacity + 10,
    capacity: 300,
    remaining: 300 - (shown.capacity + 10),
    full: false,
  });
  assert(overDisplay.capacity === shown.capacity, "maximum stays the display value above 120");
  assert(overDisplay.remaining === 0, "remaining floors at 0 when the count passes the display maximum");
  assert(overDisplay.full === false, "passing the display maximum must not close registration");

  const realCapacity = await getEventCapacity();
  const snapshot = await getCapacitySnapshot({ bypassCache: true });
  assert(snapshot.capacity === realCapacity, "capacity snapshot must stay on the real event capacity");
  assert(
    realCapacity === EVENT_GUEST_CAPACITY || realCapacity !== DISPLAY_GUEST_CAPACITY,
    `real capacity is ${realCapacity}; expected the registration cap, not the display maximum`,
  );
  assert(snapshot.capacity === realCapacity, "snapshot capacity must stay the registration cap");
  console.log(`PASS capacity snapshot stays on registration cap ${snapshot.capacity}`);

  const roomPastDisplay = Math.max(1, DISPLAY_GUEST_CAPACITY - snapshot.count + 1);
  if (snapshot.count + roomPastDisplay <= snapshot.capacity) {
    await prisma.$transaction(async (tx) => {
      await assertRegistrationFitsCapacity(tx, roomPastDisplay);
    });
    console.log(
      `PASS registration gate accepts ${roomPastDisplay} seat(s) past the display maximum (count ${snapshot.count}, cap ${snapshot.capacity})`,
    );
  } else {
    console.log("SKIP past-display acceptance: real remaining seats are already at or below the display gap");
  }

  const overflow = snapshot.capacity - snapshot.count + 1;
  let blocked = false;
  try {
    await prisma.$transaction(async (tx) => {
      await assertRegistrationFitsCapacity(tx, overflow);
    });
  } catch (err) {
    blocked = (err as { status?: number }).status === 403;
  }
  assert(blocked, `registration gate must still reject ${overflow} seat(s) beyond capacity ${snapshot.capacity}`);
  console.log(`PASS registration gate still enforces capacity ${snapshot.capacity}`);

  const base = process.env.BASE_URL;
  if (base) {
    const res = await fetch(`${base.replace(/\/$/, "")}/api/public/guests`, { cache: "no-store" });
    assert(res.ok, `public guests API returned ${res.status}`);
    const json = (await res.json()) as { count: number; capacity: number; remaining: number; full: boolean };
    assert(json.capacity === publicDisplayGuestCapacity(), `public API capacity ${json.capacity} must be the display maximum`);
    assert(json.count === snapshot.count, "public API count must stay the real registered count");
    assert(
      json.remaining === Math.max(0, json.capacity - json.count),
      "public API remaining must derive from the display maximum",
    );
    assert(json.full === snapshot.full, "public API full flag must stay tied to the real capacity");
    const home = await fetch(`${base.replace(/\/$/, "")}/`, { cache: "no-store" });
    assert(home.ok, `home page returned ${home.status}`);
    const html = await home.text();
    assert(html.includes("Guests Registered") && html.includes(String(json.capacity)), "home page must render the display maximum");
    assert(!html.includes("/ 300") && !html.includes("<!-- -->300<!-- -->"), "home page must not render 300 as the guest maximum");
    console.log(`PASS public API and home page show display maximum ${json.capacity}`);
  }

  console.log("PASS guest display checks");
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

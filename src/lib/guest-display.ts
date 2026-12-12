import type { CapacitySnapshot } from "./capacity";

/**
 * Number shown as the public guest maximum on the home counter.
 * This is display-only. Registration still uses the real event capacity.
 */
export const DISPLAY_GUEST_CAPACITY = 120;

/** Env override for the public maximum. Invalid values fall back to 120. */
export function publicDisplayGuestCapacity(): number {
  const raw = process.env.DISPLAY_GUEST_CAPACITY;
  if (raw == null || raw.trim() === "") return DISPLAY_GUEST_CAPACITY;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed);
  return DISPLAY_GUEST_CAPACITY;
}

/**
 * Public counter figures. Remaining is display max minus the real count,
 * floored at 0, so the home page does not reveal the registration cap.
 * `full` stays tied to the real cap, so the counter says Fully Booked only
 * when registration is actually closed.
 */
export function publicGuestDisplay(
  snapshot: CapacitySnapshot,
  displayCapacity = publicDisplayGuestCapacity(),
): CapacitySnapshot {
  const capacity = displayCapacity;
  return {
    count: snapshot.count,
    capacity,
    remaining: Math.max(0, capacity - snapshot.count),
    full: snapshot.full,
  };
}

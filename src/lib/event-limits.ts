/**
 * Event-night limits for United in Joy Christmas 2026.
 * Defaults live in code so a publish picks them up without new host env vars.
 * Rate limiting stays on. These values are sized for 300 guests behind one
 * venue IP, with at least 50% headroom over the legitimate burst.
 */

/** Registration seats. Previous default was 120. */
export const EVENT_GUEST_CAPACITY = 300;

/** Previous stored default. A live row still at this value is raised to 300. */
export const PREVIOUS_GUEST_CAPACITY = 120;

export const RATE_WINDOW_MS = 60_000;

/** Private Guest Code / ticket login. Was 15/min per IP. */
export const VOTER_LOGIN_PER_MIN = 600;

/**
 * Failed Private Guest Code attempts for one submitted code.
 * Opaque codes are long; this only slows repeated guesses of the same value.
 */
export const VOTER_LOGIN_FAIL_LIMIT = 8;
export const VOTER_LOGIN_FAIL_WINDOW_MS = 15 * 60_000;

/** Live Voting ballot submit. Was 300/min per IP. */
export const LIVE_VOTE_PER_MIN = 900;

/**
 * Abuse ceiling for one live poll. Code-free voting cannot uniquely identify
 * every phone; this still lets every registered guest (plus staff retries) vote
 * once while blocking unbounded stuffing from rotated cookies.
 */
export const LIVE_VOTE_MAX_PER_POLL = EVENT_GUEST_CAPACITY + 150;

/**
 * Live Voting snapshot polls.
 * Guest page polls every 1500ms while open (40/min). Projector polls every 1200ms.
 * 300 guests: 12,000/min, plus projector. 50% headroom → 18,000. Use 20,000.
 */
export const LIVE_RESULTS_PER_MIN = 20_000;

/** Live Voting device/auth check on page load. 300 guests plus retries. */
export const LIVE_AUTH_PER_MIN = 900;

/**
 * Raffle public snapshot.
 * Active draw poll interval is 800ms → 75 requests/min per viewer.
 * 300 viewers on one IP: 22,500/min. 50% headroom: 33,750. Rounded up for the
 * projector and retries.
 */
export const RAFFLE_POLL_ACTIVE_MS = 800;
export const RAFFLE_PUBLIC_PER_MIN = 36_000;

/** Talent Show ballot submit stays per guest, not per venue IP. */
export const TALENT_VOTE_PER_GUEST_PER_MIN = 20;

/** Talent Show ballot read. One load per guest, plus refreshes. */
export const TALENT_BALLOT_READ_PER_MIN = 900;

/** Group manager ticket page. */
export const MANAGE_VIEW_PER_MIN = 450;
export const MANAGE_VOTE_PER_MIN = 450;

/** Registration and ticket lookup on a shared venue network. */
export const REGISTER_PER_MIN = 450;
export const REGISTER_PER_DAY = 450;
export const REGISTER_SEATS_PER_DAY = 450;
export const REGISTER_DUP_PER_MIN = 450;
export const BOOKING_LOOKUP_PER_MIN = 450;
export const TICKET_VIEW_PER_MIN = 450;
export const TICKET_VALIDATE_PER_MIN = 450;
export const TICKET_VERIFY_PER_MIN = 450;
export const FROM_TICKET_PER_MIN = 450;

/** One staff station checking in a rush of arrivals. Was 120/min. */
export const CHECKIN_PER_STAFF_PER_MIN = 450;

/** Homepage guest counter polls every 20s. 300 viewers ≈ 900/min. */
export const PUBLIC_GUESTS_PER_MIN = 2_000;

export function rafflePublicLimit(): number {
  const raw = process.env.RAFFLE_PUBLIC_RATE_LIMIT;
  if (raw == null || raw.trim() === "") return RAFFLE_PUBLIC_PER_MIN;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed > 0) return parsed;
  return RAFFLE_PUBLIC_PER_MIN;
}

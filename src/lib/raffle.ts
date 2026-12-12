import { createHash, randomInt } from "crypto";
import {
  Prisma,
  RaffleDrawStatus,
  RaffleEligibilityMode,
  TicketStatus,
} from "@prisma/client";
import { prisma } from "./db";
import { appBaseUrl, normalizeAppBaseUrl } from "./live-voting";

export const RAFFLE_SETTINGS_ID = "default";

/** Public presentation path (no login). */
export function raffleLivePath(): string {
  return "/raffle/live";
}

export function raffleLiveUrl(origin?: string): string {
  const base = normalizeAppBaseUrl(origin || appBaseUrl());
  return `${base}${raffleLivePath()}`;
}

/** Clamp total animation to 8–12s as specified. */
export function clampAnimationDurationMs(ms: number): number {
  if (!Number.isFinite(ms)) return 10_000;
  return Math.min(12_000, Math.max(8_000, Math.round(ms)));
}

export function clampCountdownMs(ms: number, totalMs: number): number {
  if (!Number.isFinite(ms)) return 3_000;
  const capped = Math.min(5_000, Math.max(2_000, Math.round(ms)));
  return Math.min(capped, Math.max(1_000, totalMs - 4_000));
}

/**
 * Public display name — same as ticket / check-in (fullName).
 * Used for a revealed winner. Never expose email, phone, tokens, or internal ids.
 */
export function publicDisplayName(fullName: string): string {
  return fullName.trim() || "Guest";
}

/**
 * Shuffle label for the public LED screen.
 * First name plus last initial, so the reel can move without listing full names.
 * A one-word name stays as that first name.
 * The public snapshot does not use this for the eligible roster.
 */
export function publicShuffleLabel(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "Guest";
  if (parts.length === 1) return parts[0];
  const initial = parts[parts.length - 1]!.slice(0, 1).toUpperCase();
  return `${parts[0]} ${initial}.`;
}

/**
 * Placeholder labels for the public shuffle animation.
 * Must not include real guest names — the unauthenticated raffle feed is public.
 */
export function publicShuffleLabels(eligibleCount: number): string[] {
  const n = Math.max(8, Math.min(Math.floor(eligibleCount) || 0, 80));
  return Array.from({ length: n }, (_, i) => `Guest ${i + 1}`);
}

export type RaffleVisualPhase =
  | "waiting"
  | "countdown"
  | "shuffle"
  | "reveal"
  | "confirmed";

export type PublicPrizeView = {
  id: string;
  name: string;
  description: string | null;
  imageDataUrl: string | null;
  quantity: number;
  remaining: number;
};

export type PublicWinnerView = {
  displayName: string;
  prizeName: string;
  prizeImageDataUrl: string | null;
  claimed: boolean;
  confirmedAt: string;
};

export type PublicDrawView = {
  id: string;
  status: RaffleDrawStatus;
  phase: RaffleVisualPhase;
  prize: PublicPrizeView;
  winnerDisplayName: string | null;
  eligibleCount: number;
  startedAt: string;
  countdownEndsAt: string;
  shuffleEndsAt: string;
  revealAt: string;
  confirmedAt: string | null;
};

export type PublicRaffleSnapshot = {
  serverNow: string;
  phase: RaffleVisualPhase;
  eligibleCount: number;
  /** Anonymous placeholders for the visual shuffle. Never guest names. */
  shuffleNames: string[];
  currentPrize: PublicPrizeView | null;
  activeDraw: PublicDrawView | null;
  previousWinners: PublicWinnerView[];
  brand: { eventName: string; yearLabel: string };
};

const MAX_IMAGE_CHARS = 550_000; // ~400KB binary as base64 data URL
const ALLOWED_IMAGE_PREFIXES = [
  "data:image/jpeg;base64,",
  "data:image/jpg;base64,",
  "data:image/png;base64,",
  "data:image/webp;base64,",
] as const;

export function validatePrizeImageDataUrl(
  value: string | null | undefined,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (value == null || value === "") return { ok: true, value: null };
  const trimmed = value.trim();
  if (trimmed.length > MAX_IMAGE_CHARS) {
    return { ok: false, error: "Prize image is too large (max ~400KB)." };
  }
  const lower = trimmed.toLowerCase();
  if (!ALLOWED_IMAGE_PREFIXES.some((p) => lower.startsWith(p))) {
    return {
      ok: false,
      error: "Prize image must be JPEG, PNG, or WebP (data URL).",
    };
  }
  return { ok: true, value: trimmed };
}

export async function ensureRaffleSettings(
  db: Prisma.TransactionClient | typeof prisma = prisma,
) {
  return db.raffleSettings.upsert({
    where: { id: RAFFLE_SETTINGS_ID },
    create: { id: RAFFLE_SETTINGS_ID },
    update: {},
  });
}

/** Base eligibility filter: issued tickets only (excludes PENDING/REVOKED/REMOVED). */
export function baseEligibleWhere(
  mode: RaffleEligibilityMode,
): Prisma.AttendeeWhereInput {
  const where: Prisma.AttendeeWhereInput = {
    status: TicketStatus.ISSUED,
  };
  if (mode === RaffleEligibilityMode.CHECKED_IN_ONLY) {
    where.checkedInAt = { not: null };
  }
  return where;
}

export async function listEligibleAttendees(params?: {
  mode?: RaffleEligibilityMode;
  excludePreviousWinners?: boolean;
  excludeAttendeeIds?: string[];
}): Promise<{ id: string; fullName: string }[]> {
  const settings = await ensureRaffleSettings();
  const mode = params?.mode ?? settings.eligibilityMode;
  const excludeWinners =
    params?.excludePreviousWinners ?? settings.excludePreviousWinners;

  const excludedIds = new Set(params?.excludeAttendeeIds || []);
  const manual = await prisma.raffleExclusion.findMany({
    select: { attendeeId: true },
  });
  for (const row of manual) excludedIds.add(row.attendeeId);

  if (excludeWinners) {
    const winners = await prisma.raffleDraw.findMany({
      where: { status: RaffleDrawStatus.CONFIRMED },
      select: { winnerAttendeeId: true },
    });
    for (const w of winners) excludedIds.add(w.winnerAttendeeId);
  }

  const attendees = await prisma.attendee.findMany({
    where: {
      ...baseEligibleWhere(mode),
      ...(excludedIds.size
        ? { id: { notIn: [...excludedIds] } }
        : {}),
    },
    select: { id: true, fullName: true },
    orderBy: { fullName: "asc" },
  });
  return attendees;
}

export function hashEligibleIds(ids: string[]): string {
  const sorted = [...ids].sort();
  return createHash("sha256").update(sorted.join(",")).digest("hex");
}

/** Crypto-secure uniform pick. */
export function pickWinnerIndex(length: number): number {
  if (length < 1) throw new Error("NO_ELIGIBLE");
  return randomInt(0, length);
}

export function deriveVisualPhase(
  draw: {
    status: RaffleDrawStatus;
    countdownEndsAt: Date;
    shuffleEndsAt: Date;
    revealAt: Date;
  } | null,
  now: Date = new Date(),
): RaffleVisualPhase {
  if (!draw) return "waiting";
  if (draw.status === RaffleDrawStatus.CONFIRMED) return "confirmed";
  if (draw.status === RaffleDrawStatus.VOIDED) return "waiting";
  const t = now.getTime();
  if (t < draw.countdownEndsAt.getTime()) return "countdown";
  if (t < draw.shuffleEndsAt.getTime()) return "shuffle";
  return "reveal";
}

/**
 * Promote ANIMATING → REVEALED once revealAt has passed.
 * Idempotent; safe on every public/organizer poll.
 */
export async function ensureDrawRevealedIfDue(
  drawId: string,
  db: Prisma.TransactionClient | typeof prisma = prisma,
) {
  const draw = await db.raffleDraw.findUnique({ where: { id: drawId } });
  if (!draw) return null;
  const now = new Date();
  if (
    draw.status === RaffleDrawStatus.ANIMATING &&
    now.getTime() >= draw.revealAt.getTime()
  ) {
    const updated = await db.raffleDraw.update({
      where: { id: draw.id },
      data: { status: RaffleDrawStatus.REVEALED },
      include: { prize: true },
    });
    invalidatePublicRaffleSnapshot();
    return updated;
  }
  return db.raffleDraw.findUnique({
    where: { id: drawId },
    include: { prize: true },
  });
}

export async function countConfirmedForPrize(prizeId: string): Promise<number> {
  return prisma.raffleDraw.count({
    where: { prizeId, status: RaffleDrawStatus.CONFIRMED },
  });
}

export async function prizeRemaining(prizeId: string, quantity: number) {
  const confirmed = await countConfirmedForPrize(prizeId);
  return Math.max(0, quantity - confirmed);
}

type PrizeRow = {
  id: string;
  name: string;
  description: string | null;
  imageDataUrl: string | null;
  quantity: number;
};

async function toPublicPrize(prize: PrizeRow): Promise<PublicPrizeView> {
  const remaining = await prizeRemaining(prize.id, prize.quantity);
  return {
    id: prize.id,
    name: prize.name,
    description: prize.description,
    imageDataUrl: prize.imageDataUrl,
    quantity: prize.quantity,
    remaining,
  };
}

const PUBLIC_SNAPSHOT_TTL_MS = 400;
let publicSnapshotCache: { at: number; snap: PublicRaffleSnapshot } | null = null;

export function invalidatePublicRaffleSnapshot() {
  publicSnapshotCache = null;
}

function projectPublicSnapshot(
  snap: PublicRaffleSnapshot,
  now: Date,
): PublicRaffleSnapshot {
  if (!snap.activeDraw) {
    return { ...snap, serverNow: now.toISOString() };
  }
  const phase = deriveVisualPhase(
    {
      status: snap.activeDraw.status as RaffleDrawStatus,
      countdownEndsAt: new Date(snap.activeDraw.countdownEndsAt),
      shuffleEndsAt: new Date(snap.activeDraw.shuffleEndsAt),
      revealAt: new Date(snap.activeDraw.revealAt),
    },
    now,
  );
  const showWinner = phase === "reveal" || phase === "confirmed";
  return {
    ...snap,
    serverNow: now.toISOString(),
    phase,
    activeDraw: {
      ...snap.activeDraw,
      phase,
      winnerDisplayName: showWinner ? snap.activeDraw.winnerDisplayName : null,
    },
  };
}

export async function buildPublicSnapshot(
  now: Date = new Date(),
): Promise<PublicRaffleSnapshot> {
  const cachedAt = Date.now();
  if (
    publicSnapshotCache &&
    cachedAt - publicSnapshotCache.at < PUBLIC_SNAPSHOT_TTL_MS
  ) {
    // If the cached draw is due to reveal, rebuild so status can advance.
    const cachedDraw = publicSnapshotCache.snap.activeDraw;
    const revealDue =
      cachedDraw &&
      cachedDraw.status === "ANIMATING" &&
      now.getTime() >= new Date(cachedDraw.revealAt).getTime();
    if (!revealDue) {
      return projectPublicSnapshot(publicSnapshotCache.snap, now);
    }
  }

  await ensureRaffleSettings();
  const settings = await prisma.raffleSettings.findUniqueOrThrow({
    where: { id: RAFFLE_SETTINGS_ID },
  });

  let activeDraw = settings.activeDrawId
    ? await ensureDrawRevealedIfDue(settings.activeDrawId)
    : null;

  // Voided draws should not linger on the public screen.
  // Confirmed winners stay visible until the organizer starts the next prize.
  if (activeDraw && activeDraw.status === RaffleDrawStatus.VOIDED) {
    await prisma.raffleSettings.update({
      where: { id: RAFFLE_SETTINGS_ID },
      data: { activeDrawId: null },
    });
    activeDraw = null;
  }

  const eligibleCount = (await listEligibleAttendees()).length;
  const previous = await prisma.raffleDraw.findMany({
    where: { status: RaffleDrawStatus.CONFIRMED },
    orderBy: { confirmedAt: "desc" },
    take: 50,
    include: { prize: true },
  });

  // Prefer the prize on the active draw; else next active prize with remaining qty.
  let currentPrize: PublicPrizeView | null = null;
  if (activeDraw) {
    currentPrize = await toPublicPrize(activeDraw.prize);
  } else {
    const prizes = await prisma.rafflePrize.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    });
    for (const p of prizes) {
      const rem = await prizeRemaining(p.id, p.quantity);
      if (rem > 0) {
        currentPrize = {
          id: p.id,
          name: p.name,
          description: p.description,
          imageDataUrl: p.imageDataUrl,
          quantity: p.quantity,
          remaining: rem,
        };
        break;
      }
    }
  }

  const phase = deriveVisualPhase(activeDraw, now);
  const activeView: PublicDrawView | null = activeDraw
    ? {
        id: activeDraw.id,
        status: activeDraw.status,
        phase,
        prize: await toPublicPrize(activeDraw.prize),
        // Kept on the cached snapshot so a later cache hit can reveal at the
        // right time. Public responses hide this until the reveal phase.
        winnerDisplayName: activeDraw.winnerDisplayName,
        eligibleCount: activeDraw.eligibleCount,
        startedAt: activeDraw.startedAt.toISOString(),
        countdownEndsAt: activeDraw.countdownEndsAt.toISOString(),
        shuffleEndsAt: activeDraw.shuffleEndsAt.toISOString(),
        revealAt: activeDraw.revealAt.toISOString(),
        confirmedAt: activeDraw.confirmedAt?.toISOString() ?? null,
      }
    : null;

  const snap: PublicRaffleSnapshot = {
    serverNow: now.toISOString(),
    phase: activeView?.phase ?? "waiting",
    eligibleCount,
    // Placeholders only — never ship the eligible guest roster to the public feed.
    shuffleNames: publicShuffleLabels(eligibleCount),
    currentPrize,
    activeDraw: activeView,
    previousWinners: previous.map((d) => ({
      displayName: d.winnerDisplayName,
      prizeName: d.prize.name,
      prizeImageDataUrl: d.prize.imageDataUrl,
      claimed: Boolean(d.claimedAt),
      confirmedAt: (d.confirmedAt || d.createdAt).toISOString(),
    })),
    brand: {
      eventName: "United in Joy Christmas 2026",
      yearLabel: "2026",
    },
  };
  publicSnapshotCache = { at: cachedAt, snap };
  return projectPublicSnapshot(snap, now);
}

export type OrganizerRaffleStats = {
  totalRegistered: number;
  totalCheckedIn: number;
  eligibleParticipants: number;
  totalPrizes: number;
  remainingPrizes: number;
  confirmedWinners: number;
  claimed: number;
  unclaimed: number;
};

export async function buildOrganizerStats(): Promise<OrganizerRaffleStats> {
  const settings = await ensureRaffleSettings();
  const [totalRegistered, totalCheckedIn, eligible, prizes, confirmed] =
    await Promise.all([
      prisma.attendee.count({
        where: { status: { not: TicketStatus.REMOVED } },
      }),
      prisma.attendee.count({
        where: { status: TicketStatus.ISSUED, checkedInAt: { not: null } },
      }),
      listEligibleAttendees(),
      prisma.rafflePrize.findMany({ where: { isActive: true } }),
      prisma.raffleDraw.findMany({
        where: { status: RaffleDrawStatus.CONFIRMED },
        select: { claimedAt: true, prizeId: true },
      }),
    ]);

  let remainingPrizes = 0;
  for (const p of prizes) {
    remainingPrizes += await prizeRemaining(p.id, p.quantity);
  }
  const claimed = confirmed.filter((c) => c.claimedAt).length;
  return {
    totalRegistered,
    totalCheckedIn,
    eligibleParticipants: eligible.length,
    totalPrizes: prizes.reduce((s, p) => s + p.quantity, 0),
    remainingPrizes,
    confirmedWinners: confirmed.length,
    claimed,
    unclaimed: confirmed.length - claimed,
  };
}

export type StartDrawResult =
  | { ok: true; draw: Awaited<ReturnType<typeof loadDrawWithPrize>>; replay: boolean }
  | { ok: false; error: string; status: number };

async function loadDrawWithPrize(id: string) {
  return prisma.raffleDraw.findUniqueOrThrow({
    where: { id },
    include: { prize: true, winnerAttendee: { select: { id: true, fullName: true } } },
  });
}

/**
 * Start a draw: snapshot eligibility, crypto-secure pick, write timeline, lock active draw.
 * Concurrent starts are rejected by partial unique index + settings row lock.
 */
export async function startDraw(params: {
  prizeId: string;
  idempotencyKey: string;
  actorId: string;
  actorLabel: string;
}): Promise<StartDrawResult> {
  const key = params.idempotencyKey.trim().slice(0, 80);
  if (!key) return { ok: false, error: "Idempotency key required.", status: 400 };

  const existing = await prisma.raffleDraw.findUnique({
    where: { idempotencyKey: key },
    include: { prize: true, winnerAttendee: { select: { id: true, fullName: true } } },
  });
  if (existing) {
    invalidatePublicRaffleSnapshot();
    return { ok: true, draw: existing, replay: true };
  }

  try {
    const draw = await prisma.$transaction(async (tx) => {
      // Lock settings row so only one start succeeds.
      await tx.$queryRaw`SELECT id FROM "RaffleSettings" WHERE id = ${RAFFLE_SETTINGS_ID} FOR UPDATE`;
      const settings = await tx.raffleSettings.findUniqueOrThrow({
        where: { id: RAFFLE_SETTINGS_ID },
      });

      if (settings.activeDrawId) {
        const active = await tx.raffleDraw.findUnique({
          where: { id: settings.activeDrawId },
        });
        if (
          active &&
          (active.status === RaffleDrawStatus.ANIMATING ||
            active.status === RaffleDrawStatus.REVEALED)
        ) {
          throw Object.assign(new Error("DRAW_IN_PROGRESS"), { code: "DRAW_IN_PROGRESS" });
        }
        // Confirmed announcement may still be on screen — clear before new draw.
        if (active && active.status === RaffleDrawStatus.CONFIRMED) {
          await tx.raffleSettings.update({
            where: { id: RAFFLE_SETTINGS_ID },
            data: { activeDrawId: null },
          });
        }
      }

      const prize = await tx.rafflePrize.findUnique({ where: { id: params.prizeId } });
      if (!prize || !prize.isActive) {
        throw Object.assign(new Error("PRIZE_NOT_FOUND"), { code: "PRIZE_NOT_FOUND" });
      }

      const confirmedCount = await tx.raffleDraw.count({
        where: { prizeId: prize.id, status: RaffleDrawStatus.CONFIRMED },
      });
      if (confirmedCount >= prize.quantity) {
        throw Object.assign(new Error("PRIZE_EXHAUSTED"), { code: "PRIZE_EXHAUSTED" });
      }

      const excludedIds = new Set<string>();
      const manual = await tx.raffleExclusion.findMany({ select: { attendeeId: true } });
      for (const row of manual) excludedIds.add(row.attendeeId);
      if (settings.excludePreviousWinners) {
        const winners = await tx.raffleDraw.findMany({
          where: { status: RaffleDrawStatus.CONFIRMED },
          select: { winnerAttendeeId: true },
        });
        for (const w of winners) excludedIds.add(w.winnerAttendeeId);
      }

      const eligible = await tx.attendee.findMany({
        where: {
          ...baseEligibleWhere(settings.eligibilityMode),
          ...(excludedIds.size ? { id: { notIn: [...excludedIds] } } : {}),
        },
        select: { id: true, fullName: true },
      });
      if (eligible.length === 0) {
        throw Object.assign(new Error("NO_ELIGIBLE"), { code: "NO_ELIGIBLE" });
      }

      const idx = pickWinnerIndex(eligible.length);
      const winner = eligible[idx]!;
      const ids = eligible.map((e) => e.id);
      const snapshotHash = hashEligibleIds(ids);

      const totalMs = clampAnimationDurationMs(settings.animationDurationMs);
      const countdownMs = clampCountdownMs(settings.countdownMs, totalMs);
      const shuffleMs = totalMs - countdownMs;
      const startedAt = new Date();
      const countdownEndsAt = new Date(startedAt.getTime() + countdownMs);
      const shuffleEndsAt = new Date(countdownEndsAt.getTime() + shuffleMs);
      const revealAt = shuffleEndsAt;

      const created = await tx.raffleDraw.create({
        data: {
          prizeId: prize.id,
          idempotencyKey: key,
          winnerAttendeeId: winner.id,
          winnerDisplayName: publicDisplayName(winner.fullName),
          eligibleCount: eligible.length,
          eligibleSnapshotHash: snapshotHash,
          status: RaffleDrawStatus.ANIMATING,
          startedAt,
          countdownEndsAt,
          shuffleEndsAt,
          revealAt,
          createdById: params.actorId,
        },
        include: {
          prize: true,
          winnerAttendee: { select: { id: true, fullName: true } },
        },
      });

      await tx.raffleSettings.update({
        where: { id: RAFFLE_SETTINGS_ID },
        data: { activeDrawId: created.id },
      });

      await tx.auditLog.create({
        data: {
          actorId: params.actorId,
          actorLabel: params.actorLabel,
          action: "raffle.draw.start",
          entityType: "RaffleDraw",
          entityId: created.id,
          detail: `prize=${prize.name}; winnerAttendeeId=${winner.id}; eligible=${eligible.length}; hash=${snapshotHash.slice(0, 12)}; durationMs=${totalMs}`,
        },
      });

      return created;
    });

    invalidatePublicRaffleSnapshot();
    return { ok: true, draw, replay: false };
  } catch (err) {
    const code =
      err && typeof err === "object" && "code" in err
        ? String((err as { code?: string }).code)
        : "";
    if (code === "DRAW_IN_PROGRESS" || code === "P2002") {
      return {
        ok: false,
        error: "A draw is already in progress.",
        status: 409,
      };
    }
    if (code === "PRIZE_NOT_FOUND") {
      return { ok: false, error: "Prize not found.", status: 404 };
    }
    if (code === "PRIZE_EXHAUSTED") {
      return { ok: false, error: "No remaining quantity for this prize.", status: 409 };
    }
    if (code === "NO_ELIGIBLE") {
      return { ok: false, error: "No eligible participants.", status: 409 };
    }
    throw err;
  }
}

export async function confirmDraw(params: {
  drawId: string;
  actorId: string;
  actorLabel: string;
}) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "RaffleSettings" WHERE id = ${RAFFLE_SETTINGS_ID} FOR UPDATE`;
    const draw = await tx.raffleDraw.findUnique({ where: { id: params.drawId } });
    if (!draw) return { ok: false as const, error: "Draw not found.", status: 404 };
    if (draw.status === RaffleDrawStatus.CONFIRMED) {
      return { ok: true as const, draw, replay: true };
    }
    if (
      draw.status !== RaffleDrawStatus.REVEALED &&
      draw.status !== RaffleDrawStatus.ANIMATING
    ) {
      return { ok: false as const, error: "Draw cannot be confirmed.", status: 409 };
    }
    const now = new Date();
    if (draw.status === RaffleDrawStatus.ANIMATING && now < draw.revealAt) {
      return {
        ok: false as const,
        error: "Wait for the reveal to finish before confirming.",
        status: 409,
      };
    }
    const updated = await tx.raffleDraw.update({
      where: { id: draw.id },
      data: {
        status: RaffleDrawStatus.CONFIRMED,
        confirmedAt: now,
      },
      include: { prize: true },
    });
    // Keep activeDrawId so the public congrats screen stays until the next draw.
    await tx.raffleSettings.update({
      where: { id: RAFFLE_SETTINGS_ID },
      data: { activeDrawId: draw.id },
    });
    await tx.auditLog.create({
      data: {
        actorId: params.actorId,
        actorLabel: params.actorLabel,
        action: "raffle.draw.confirm",
        entityType: "RaffleDraw",
        entityId: draw.id,
        detail: `winner=${draw.winnerDisplayName}; prizeId=${draw.prizeId}`,
      },
    });
    invalidatePublicRaffleSnapshot();
    return { ok: true as const, draw: updated, replay: false };
  });
}

export async function voidAndRedraw(params: {
  drawId: string;
  reason: string;
  idempotencyKey: string;
  actorId: string;
  actorLabel: string;
}): Promise<StartDrawResult & { voidedId?: string }> {
  const reason = params.reason.trim();
  if (reason.length < 3) {
    return { ok: false, error: "Redraw reason is required (min 3 characters).", status: 400 };
  }

  const voided = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "RaffleSettings" WHERE id = ${RAFFLE_SETTINGS_ID} FOR UPDATE`;
    const draw = await tx.raffleDraw.findUnique({ where: { id: params.drawId } });
    if (!draw) {
      throw Object.assign(new Error("NOT_FOUND"), { code: "NOT_FOUND" });
    }
    if (draw.status === RaffleDrawStatus.VOIDED) {
      return draw;
    }
    if (draw.status === RaffleDrawStatus.CONFIRMED && draw.claimedAt) {
      throw Object.assign(new Error("ALREADY_CLAIMED"), { code: "ALREADY_CLAIMED" });
    }
    if (
      draw.status !== RaffleDrawStatus.REVEALED &&
      draw.status !== RaffleDrawStatus.ANIMATING &&
      draw.status !== RaffleDrawStatus.CONFIRMED
    ) {
      throw Object.assign(new Error("BAD_STATUS"), { code: "BAD_STATUS" });
    }
    const updated = await tx.raffleDraw.update({
      where: { id: draw.id },
      data: {
        status: RaffleDrawStatus.VOIDED,
        voidedAt: new Date(),
        voidReason: reason.slice(0, 500),
        confirmedAt: null,
      },
    });
    await tx.raffleSettings.update({
      where: { id: RAFFLE_SETTINGS_ID },
      data: { activeDrawId: null },
    });
    await tx.auditLog.create({
      data: {
        actorId: params.actorId,
        actorLabel: params.actorLabel,
        action: "raffle.draw.void",
        entityType: "RaffleDraw",
        entityId: draw.id,
        detail: `reason=${reason.slice(0, 200)}; priorWinner=${draw.winnerAttendeeId}`,
      },
    });
    return updated;
  }).catch((err) => {
    const code =
      err && typeof err === "object" && "code" in err
        ? String((err as { code?: string }).code)
        : "";
    if (code === "NOT_FOUND") return { error: "Draw not found.", status: 404 } as const;
    if (code === "ALREADY_CLAIMED")
      return { error: "Claimed winners cannot be redrawn.", status: 409 } as const;
    if (code === "BAD_STATUS")
      return { error: "Draw cannot be voided.", status: 409 } as const;
    throw err;
  });

  if ("error" in voided) {
    return { ok: false, error: voided.error, status: voided.status };
  }

  const started = await startDraw({
    prizeId: voided.prizeId,
    idempotencyKey: params.idempotencyKey,
    actorId: params.actorId,
    actorLabel: params.actorLabel,
  });
  if (!started.ok) return started;
  invalidatePublicRaffleSnapshot();
  return { ...started, voidedId: voided.id };
}

export async function markClaimed(params: {
  drawId: string;
  actorId: string;
  actorLabel: string;
}) {
  const draw = await prisma.raffleDraw.findUnique({ where: { id: params.drawId } });
  if (!draw) return { ok: false as const, error: "Draw not found.", status: 404 };
  if (draw.status !== RaffleDrawStatus.CONFIRMED) {
    return { ok: false as const, error: "Only confirmed winners can be claimed.", status: 409 };
  }
  if (draw.claimedAt) {
    return { ok: true as const, draw, replay: true };
  }
  const updated = await prisma.raffleDraw.update({
    where: { id: draw.id },
    data: { claimedAt: new Date() },
    include: { prize: true },
  });
  await prisma.auditLog.create({
    data: {
      actorId: params.actorId,
      actorLabel: params.actorLabel,
      action: "raffle.draw.claim",
      entityType: "RaffleDraw",
      entityId: draw.id,
      detail: `winner=${draw.winnerDisplayName}`,
    },
  });
  invalidatePublicRaffleSnapshot();
  return { ok: true as const, draw: updated, replay: false };
}

export async function resetRaffle(params: {
  confirmation: string;
  actorId: string;
  actorLabel: string;
}) {
  if (params.confirmation.trim() !== "RESET RAFFLE") {
    return {
      ok: false as const,
      error: 'Type RESET RAFFLE to confirm.',
      status: 400,
    };
  }
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "RaffleSettings" WHERE id = ${RAFFLE_SETTINGS_ID} FOR UPDATE`;
    await tx.raffleSettings.update({
      where: { id: RAFFLE_SETTINGS_ID },
      data: { activeDrawId: null },
    });
    await tx.raffleDraw.deleteMany({});
    await tx.raffleExclusion.deleteMany({});
    await tx.auditLog.create({
      data: {
        actorId: params.actorId,
        actorLabel: params.actorLabel,
        action: "raffle.reset",
        entityType: "RaffleSettings",
        entityId: RAFFLE_SETTINGS_ID,
        detail: "All draws and exclusions cleared; prizes retained.",
      },
    });
  });
  invalidatePublicRaffleSnapshot();
  return { ok: true as const };
}

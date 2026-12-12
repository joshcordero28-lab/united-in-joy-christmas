import { randomBytes } from "crypto";
import { LivePollStatus, Prisma } from "@prisma/client";
import { prisma } from "./db";

/** Max characters per choice label (unchanged). There is no cap on how many choices a poll may have. */
export const LIVE_POLL_CHOICE_LABEL_MAX = 80;

/**
 * Soft ceiling for Live Voting create/update JSON. 100 choices of 80-char labels
 * is well under 20 KB; this only rejects runaway payloads.
 */
export const LIVE_POLL_JSON_MAX_BYTES = 1_000_000;

export { DELETE_POLL_CONFIRM } from "./live-voting-copy";

export type LivePollPhase = "draft" | "waiting" | "open" | "closed";

export async function readLivePollJson(
  request: Request,
): Promise<{ ok: true; body: unknown } | { ok: false; status: number; error: string }> {
  const declared = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(declared) && declared > LIVE_POLL_JSON_MAX_BYTES) {
    return { ok: false, status: 413, error: "Poll payload is too large." };
  }
  let text: string;
  try {
    text = await request.text();
  } catch {
    return { ok: false, status: 400, error: "Could not read poll payload." };
  }
  if (text.length > LIVE_POLL_JSON_MAX_BYTES) {
    return { ok: false, status: 413, error: "Poll payload is too large." };
  }
  try {
    return { ok: true, body: text ? JSON.parse(text) : {} };
  } catch {
    return { ok: false, status: 400, error: "Invalid JSON." };
  }
}

/** Remove a poll and every choice/vote row. Safe if the poll is already gone. */
export async function deleteLivePollCascade(pollId: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.livePoll.findUnique({
      where: { id: pollId },
      select: { id: true },
    });
    if (!existing) return false;
    await tx.livePollVote.deleteMany({ where: { pollId } });
    await tx.livePollChoice.deleteMany({ where: { pollId } });
    await tx.livePoll.delete({ where: { id: pollId } });
    return true;
  });
}

export type LivePollChoiceView = {
  id: string;
  label: string;
  sortOrder: number;
  votes: number;
};

export type LivePollPublicSnapshot = {
  publicId: string;
  title: string;
  phase: LivePollPhase;
  durationSeconds: number;
  opensAt: string | null;
  closesAt: string | null;
  serverNow: string;
  remainingMs: number;
  choices: LivePollChoiceView[];
  totalVotes: number;
  /** Present when phase === "closed". */
  result: {
    kind: "winner" | "tie" | "no_votes";
    winners: { id: string; label: string; votes: number }[];
  } | null;
};

type PollRow = {
  id: string;
  publicId: string;
  title: string;
  status: LivePollStatus;
  durationSeconds: number;
  opensAt: Date | null;
  closesAt: Date | null;
  choices: { id: string; label: string; sortOrder: number }[];
};

/** Opaque public slug for guest/projector URLs. Prefixed so it never looks like a cuid. */
export function generateLivePollPublicId(): string {
  return `lv_${randomBytes(9).toString("base64url")}`;
}

/**
 * Normalize APP_BASE_URL / origin. A scheme-less value like
 * `united-in-joy.apps.grok.bot` must become an absolute URL — otherwise
 * browsers treat it as a path and double the host
 * (`/united-in-joy.apps.grok.bot/live-vote/...`).
 */
export function normalizeAppBaseUrl(raw: string): string {
  let base = raw.trim().replace(/\/$/, "");
  if (!base) return "http://127.0.0.1:3000";
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(base)) {
    const host = base.replace(/^\/+/, "");
    const isLocal =
      /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host) ||
      host.startsWith("localhost:") ||
      host.startsWith("127.0.0.1:");
    base = `${isLocal ? "http" : "https"}://${host}`;
  }
  return base.replace(/\/$/, "");
}

export function appBaseUrl(): string {
  return normalizeAppBaseUrl(process.env.APP_BASE_URL || "http://127.0.0.1:3000");
}

/** Path-only guest URL (preferred in the browser so links match the host you are on). */
export function liveVotePath(publicId: string): string {
  return `/live-vote/${encodeURIComponent(publicId)}`;
}

export function liveProjectorPath(publicId: string): string {
  return `${liveVotePath(publicId)}/projector`;
}

export function liveVoteUrl(publicId: string, origin?: string): string {
  const base = normalizeAppBaseUrl(origin || appBaseUrl());
  return `${base}${liveVotePath(publicId)}`;
}

export function liveProjectorUrl(publicId: string, origin?: string): string {
  const base = normalizeAppBaseUrl(origin || appBaseUrl());
  return `${base}${liveProjectorPath(publicId)}`;
}

/** Derive phase from status + server timestamps (never from client clocks). */
export function deriveLivePollPhase(
  poll: { status: LivePollStatus; opensAt: Date | null; closesAt: Date | null },
  now: Date = new Date(),
): LivePollPhase {
  if (poll.status === LivePollStatus.DRAFT) return "draft";
  if (poll.status === LivePollStatus.CLOSED) return "closed";
  if (poll.closesAt && now.getTime() >= poll.closesAt.getTime()) return "closed";
  if (poll.opensAt && now.getTime() >= poll.opensAt.getTime()) return "open";
  // OPEN status but opensAt in the future (shouldn't happen) — treat as waiting.
  return "waiting";
}

export function remainingMsForPoll(
  poll: { closesAt: Date | null },
  phase: LivePollPhase,
  now: Date = new Date(),
): number {
  if (phase !== "open" || !poll.closesAt) return 0;
  return Math.max(0, poll.closesAt.getTime() - now.getTime());
}

/**
 * Persist CLOSED when the timer has elapsed while status is still OPEN.
 * Safe to call on every read/vote — idempotent.
 */
/** Serialize vote, close, and start against the same poll row. */
export async function lockLivePollRow(
  tx: Prisma.TransactionClient,
  pollId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "LivePoll" WHERE id = ${pollId} FOR UPDATE`;
}

export async function ensureLivePollClosedIfExpired(
  pollId: string,
  db: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<PollRow | null> {
  const poll = await db.livePoll.findUnique({
    where: { id: pollId },
    include: {
      choices: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
    },
  });
  if (!poll) return null;

  const now = new Date();
  if (
    poll.status === LivePollStatus.OPEN &&
    poll.closesAt &&
    now.getTime() >= poll.closesAt.getTime()
  ) {
    // Conditional update so a concurrent manual close keeps its own closesAt.
    await db.livePoll.updateMany({
      where: {
        id: poll.id,
        status: LivePollStatus.OPEN,
        closesAt: { lte: now },
      },
      data: { status: LivePollStatus.CLOSED },
    });
    const updated = await db.livePoll.findUnique({
      where: { id: poll.id },
      include: {
        choices: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
      },
    });
    return updated;
  }
  return poll;
}

/**
 * Resolve a guest/projector slug. Prefer publicId; also accept the internal cuid
 * so a mistaken organizer link that used `id` still loads instead of 404ing.
 */
export async function ensureLivePollClosedIfExpiredByPublicId(
  slug: string,
): Promise<PollRow | null> {
  const key = slug.trim();
  if (!key) return null;

  const byPublicId = await prisma.livePoll.findUnique({
    where: { publicId: key },
    select: { id: true },
  });
  if (byPublicId) return ensureLivePollClosedIfExpired(byPublicId.id);

  const byId = await prisma.livePoll.findUnique({
    where: { id: key },
    select: { id: true },
  });
  if (!byId) return null;
  return ensureLivePollClosedIfExpired(byId.id);
}

export async function tallyLivePollVotes(
  pollId: string,
  choiceIds: string[],
): Promise<Map<string, number>> {
  const tallies = await prisma.livePollVote.groupBy({
    by: ["choiceId"],
    where: { pollId },
    _count: { _all: true },
  });
  const map = new Map<string, number>(choiceIds.map((id) => [id, 0]));
  for (const row of tallies) {
    map.set(row.choiceId, row._count._all);
  }
  return map;
}

export function buildResultSummary(
  choices: LivePollChoiceView[],
): LivePollPublicSnapshot["result"] {
  const total = choices.reduce((s, c) => s + c.votes, 0);
  if (total === 0) {
    return { kind: "no_votes", winners: [] };
  }
  const top = Math.max(...choices.map((c) => c.votes));
  const winners = choices
    .filter((c) => c.votes === top)
    .map((c) => ({ id: c.id, label: c.label, votes: c.votes }));
  return {
    kind: winners.length > 1 ? "tie" : "winner",
    winners,
  };
}

export async function buildPublicSnapshot(
  poll: PollRow,
  now: Date = new Date(),
): Promise<LivePollPublicSnapshot> {
  const phase = deriveLivePollPhase(poll, now);
  const counts =
    phase === "draft"
      ? new Map(poll.choices.map((c) => [c.id, 0]))
      : await tallyLivePollVotes(
          poll.id,
          poll.choices.map((c) => c.id),
        );

  const choices: LivePollChoiceView[] = poll.choices.map((c) => ({
    id: c.id,
    label: c.label,
    sortOrder: c.sortOrder,
    votes: counts.get(c.id) ?? 0,
  }));
  const totalVotes = choices.reduce((s, c) => s + c.votes, 0);

  return {
    publicId: poll.publicId,
    title: poll.title,
    phase: phase === "draft" ? "waiting" : phase, // guests/projector never see draft as draft via public id after start; draft polls may still be previewed by projector before start
    durationSeconds: poll.durationSeconds,
    opensAt: poll.opensAt?.toISOString() ?? null,
    closesAt: poll.closesAt?.toISOString() ?? null,
    serverNow: now.toISOString(),
    remainingMs: remainingMsForPoll(poll, phase, now),
    choices,
    totalVotes,
    result: phase === "closed" ? buildResultSummary(choices) : null,
  };
}

/** Organizer-facing snapshot includes draft phase and poll id. */
export async function buildOrganizerPollView(poll: PollRow, now: Date = new Date()) {
  const phase = deriveLivePollPhase(poll, now);
  const counts = await tallyLivePollVotes(
    poll.id,
    poll.choices.map((c) => c.id),
  );
  const choices: LivePollChoiceView[] = poll.choices.map((c) => ({
    id: c.id,
    label: c.label,
    sortOrder: c.sortOrder,
    votes: counts.get(c.id) ?? 0,
  }));
  const totalVotes = choices.reduce((s, c) => s + c.votes, 0);

  return {
    id: poll.id,
    publicId: poll.publicId,
    title: poll.title,
    status: poll.status,
    phase,
    durationSeconds: poll.durationSeconds,
    opensAt: poll.opensAt?.toISOString() ?? null,
    closesAt: poll.closesAt?.toISOString() ?? null,
    serverNow: now.toISOString(),
    remainingMs: remainingMsForPoll(poll, phase, now),
    choices,
    totalVotes,
    votePath: liveVotePath(poll.publicId),
    projectorPath: liveProjectorPath(poll.publicId),
    voteUrl: liveVoteUrl(poll.publicId),
    projectorUrl: liveProjectorUrl(poll.publicId),
    result: phase === "closed" ? buildResultSummary(choices) : null,
  };
}

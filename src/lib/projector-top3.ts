/**
 * Presentation ranking for the Live Voting projector Top 3.
 * Counts always come from the authoritative public snapshot.
 * This module never invents, rounds up, or randomizes vote totals.
 */

export type ProjectorChoice = {
  id: string;
  label: string;
  sortOrder: number;
  votes: number;
};

export type RankedTopChoice = ProjectorChoice & {
  /** Display order among the three shown cards (1, 2, 3). */
  displayRank: 1 | 2 | 3;
  /** Competition place from vote totals across every choice. */
  place: number;
  tied: boolean;
  percent: number;
  medal: "gold" | "silver" | "bronze";
};

export type SnapshotGuard = {
  serverNow: string;
  totalVotes: number;
  phase: string;
};

const PHASE_RANK: Record<string, number> = {
  waiting: 0,
  open: 1,
  closed: 2,
};

/**
 * Stable order: more votes first, then lower sortOrder, then id.
 * The same inputs always produce the same Top 3 membership.
 */
export function compareProjectorChoices(a: ProjectorChoice, b: ProjectorChoice): number {
  if (b.votes !== a.votes) return b.votes - a.votes;
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

export function medalForPlace(place: number): "gold" | "silver" | "bronze" {
  if (place <= 1) return "gold";
  if (place === 2) return "silver";
  return "bronze";
}

/**
 * Percent of ALL valid votes, including choices outside the Top 3.
 */
export function votePercent(votes: number, totalVotes: number): number {
  if (totalVotes <= 0) return 0;
  return (votes / totalVotes) * 100;
}

export function selectTop3(
  choices: ProjectorChoice[],
  totalVotes: number,
): RankedTopChoice[] {
  const voteFrequency = new Map<number, number>();
  for (const choice of choices) {
    voteFrequency.set(choice.votes, (voteFrequency.get(choice.votes) || 0) + 1);
  }

  const ordered = [...choices].sort(compareProjectorChoices);
  return ordered.slice(0, 3).map((choice, index) => {
    const place = 1 + choices.filter((other) => other.votes > choice.votes).length;
    return {
      ...choice,
      displayRank: (index + 1) as 1 | 2 | 3,
      place,
      tied: (voteFrequency.get(choice.votes) || 0) > 1,
      percent: votePercent(choice.votes, totalVotes),
      medal: medalForPlace(place),
    };
  });
}

/** Unique leader only. A first-place tie returns null so the crown is never awarded on a tie. */
export function uniqueLeaderId(choices: ProjectorChoice[]): string | null {
  if (choices.length === 0) return null;
  const topVotes = Math.max(...choices.map((c) => c.votes));
  if (topVotes <= 0) return null;
  const leaders = choices.filter((c) => c.votes === topVotes);
  return leaders.length === 1 ? leaders[0]!.id : null;
}

/**
 * Drop stale projector snapshots so an older poll cannot overwrite a newer one.
 * Votes only move forward. Phase only moves waiting → open → closed.
 */
export function acceptProjectorSnapshot(
  previous: SnapshotGuard | null,
  incoming: SnapshotGuard,
): boolean {
  if (!previous) return true;
  const prevMs = Date.parse(previous.serverNow);
  const nextMs = Date.parse(incoming.serverNow);
  if (Number.isFinite(prevMs) && Number.isFinite(nextMs) && nextMs < prevMs) {
    return false;
  }
  const prevPhase = PHASE_RANK[previous.phase] ?? 0;
  const nextPhase = PHASE_RANK[incoming.phase] ?? 0;
  if (nextPhase < prevPhase) return false;
  if (incoming.totalVotes < previous.totalVotes) return false;
  return true;
}

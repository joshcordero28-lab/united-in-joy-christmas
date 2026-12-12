"use client";

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  selectTop3,
  uniqueLeaderId,
  type ProjectorChoice,
  type RankedTopChoice,
} from "@/lib/projector-top3";

const FLIP_MS = 480;
const COUNT_MS = 420;

type Props = {
  choices: ProjectorChoice[];
  totalVotes: number;
  frozen?: boolean;
};

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function AnimatedVotes({ value }: { value: number }) {
  const [shown, setShown] = useState(value);
  const shownRef = useRef(value);
  const [pulse, setPulse] = useState(false);

  useEffect(() => {
    const from = shownRef.current;
    const to = value;
    if (from === to) {
      setShown(to);
      return;
    }
    setPulse(true);
    const pulseTimer = window.setTimeout(() => setPulse(false), 500);
    if (prefersReducedMotion()) {
      shownRef.current = to;
      setShown(to);
      return () => window.clearTimeout(pulseTimer);
    }
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / COUNT_MS);
      const eased = 1 - (1 - t) * (1 - t);
      const next = Math.round(from + (to - from) * eased);
      shownRef.current = next;
      setShown(next);
      if (t < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        shownRef.current = to;
        setShown(to);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(pulseTimer);
    };
  }, [value]);

  return (
    <span
      className={`top3-votes tabular-nums${pulse ? " top3-votes-pulse" : ""}`}
      data-authoritative-votes={value}
      data-shown-votes={shown}
    >
      {shown}
    </span>
  );
}

function placeLabel(row: RankedTopChoice): string {
  if (row.tied) return `Tied for ${ordinal(row.place)}`;
  return ordinal(row.place);
}

function ordinal(place: number): string {
  if (place === 1) return "1st";
  if (place === 2) return "2nd";
  if (place === 3) return "3rd";
  return `${place}th`;
}

function LeaderCard({
  row,
  crowned,
  glow,
  exiting,
}: {
  row: RankedTopChoice;
  crowned: boolean;
  glow: boolean;
  exiting?: boolean;
}) {
  const pctLabel = `${Math.round(row.percent)}%`;
  return (
    <article
      className={`top3-card top3-${row.medal}${glow ? " top3-glow" : ""}${row.tied ? " top3-tied" : ""}${
        exiting ? " top3-exiting" : ""
      }`}
      data-choice-id={row.id}
      data-place={row.place}
      data-tied={row.tied ? "true" : "false"}
      data-votes={row.votes}
      data-medal={row.medal}
    >
      <div className="top3-rank">
        {crowned ? (
          <span className="top3-crown" aria-hidden data-testid="top3-crown">
            ♛
          </span>
        ) : (
          <span className="top3-medal-mark" aria-hidden>
            {row.medal === "gold" ? "1" : row.medal === "silver" ? "2" : "3"}
          </span>
        )}
        <span className="top3-place">{placeLabel(row)}</span>
      </div>
      <div className="top3-body">
        <h2 className="top3-name" title={row.label}>
          {row.label}
        </h2>
        <div className="top3-meta">
          <AnimatedVotes value={row.votes} />
          <span className="top3-votes-unit">votes</span>
          <span className="top3-percent tabular-nums">{pctLabel}</span>
        </div>
        <div
          className="top3-bar"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(row.percent)}
          aria-label={`${row.label}: ${row.votes} votes, ${pctLabel} of all votes`}
        >
          <div className="top3-bar-fill" style={{ width: `${row.percent}%` }} />
        </div>
      </div>
    </article>
  );
}

export const Top3Leaderboard = memo(function Top3Leaderboard({
  choices,
  totalVotes,
  frozen,
}: Props) {
  const ranked = useMemo(() => selectTop3(choices, totalVotes), [choices, totalVotes]);
  const leaderId = useMemo(() => uniqueLeaderId(choices), [choices]);
  const boardRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef(new Map<string, HTMLElement>());
  const prevRects = useRef(new Map<string, DOMRect>());
  const prevIds = useRef<string[]>([]);
  const prevLeader = useRef<string | null>(null);
  const [shown, setShown] = useState<RankedTopChoice[]>(ranked);
  const [exitingIds, setExitingIds] = useState<string[]>([]);
  const [glowId, setGlowId] = useState<string | null>(null);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const signature = ranked.map((r) => `${r.id}:${r.votes}:${r.place}:${r.tied}`).join("|");
  const shownSignature = shown.map((r) => `${r.id}:${r.votes}:${r.place}:${r.tied}`).join("|");

  useEffect(() => {
    const reduced = prefersReducedMotion() || Boolean(frozen);
    const currentIds = shownRef.current.map((row) => row.id);
    const nextIds = ranked.map((row) => row.id);
    const leaving = currentIds.filter((id) => !nextIds.includes(id));
    if (reduced || leaving.length === 0 || currentIds.length === 0) {
      setExitingIds([]);
      setShown(ranked);
      return;
    }
    setExitingIds(leaving);
    const timer = window.setTimeout(() => {
      setExitingIds([]);
      setShown(ranked);
    }, 320);
    return () => {
      window.clearTimeout(timer);
      // A newer snapshot arrived mid-exit: jump straight to the latest board.
      setExitingIds([]);
      setShown(ranked);
    };
  }, [signature, ranked, frozen]);

  useLayoutEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    const reduced = prefersReducedMotion();
    const nextRects = new Map<string, DOMRect>();
    const nextIds = shown.map((r) => r.id);

    for (const id of nextIds) {
      const el = cardRefs.current.get(id);
      if (!el) continue;
      el.getAnimations().forEach((animation) => animation.cancel());
      const next = el.getBoundingClientRect();
      nextRects.set(id, next);
      const prev = prevRects.current.get(id);
      if (!reduced && prev) {
        const dy = prev.top - next.top;
        const dx = prev.left - next.left;
        if (Math.abs(dy) > 1 || Math.abs(dx) > 1) {
          el.animate(
            [
              { transform: `translate(${dx}px, ${dy}px)` },
              { transform: "translate(0, 0)" },
            ],
            { duration: FLIP_MS, easing: "cubic-bezier(.2,.8,.2,1)" },
          );
        }
      } else if (!reduced && !prev && prevIds.current.length > 0) {
        el.animate(
          [
            { opacity: 0, transform: "translateX(36px)" },
            { opacity: 1, transform: "translateX(0)" },
          ],
          { duration: 420, easing: "ease-out" },
        );
      }
    }

    prevRects.current = nextRects;
    prevIds.current = nextIds;

    if (leaderId && leaderId !== prevLeader.current && prevLeader.current !== null) {
      setGlowId(leaderId);
      window.setTimeout(() => setGlowId((cur) => (cur === leaderId ? null : cur)), 1400);
    }
    prevLeader.current = leaderId;
  }, [shownSignature, leaderId, shown]);

  return (
    <div
      ref={boardRef}
      className={`top3-board${frozen ? " top3-frozen" : ""}`}
      data-testid="top3-leaderboard"
      data-leader-id={leaderId || ""}
      data-frozen={frozen ? "true" : "false"}
    >
      {shown.map((row) => (
        <div
          key={row.id}
          className="top3-slot"
          ref={(node) => {
            if (node) cardRefs.current.set(row.id, node);
            else cardRefs.current.delete(row.id);
          }}
        >
          <LeaderCard
            row={row}
            crowned={leaderId === row.id}
            glow={glowId === row.id}
            exiting={exitingIds.includes(row.id)}
          />
        </div>
      ))}
    </div>
  );
});

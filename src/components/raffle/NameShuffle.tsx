"use client";

import { useEffect, useMemo, useState } from "react";

type Props = {
  /** Names used only for visual shuffle (not the real winner source). */
  pool: string[];
  /** Revealed when phase is reveal/confirmed. */
  winnerName: string | null;
  phase: "countdown" | "shuffle" | "reveal" | "confirmed" | "waiting";
  /** Server timeline for shuffle progress 0→1. */
  shuffleStartedAt: number;
  shuffleEndsAt: number;
  serverOffsetMs: number;
};

/**
 * Slot-machine style name reel. Animation is purely visual —
 * winner is always the server-chosen name revealed at the end.
 */
export function NameShuffle({
  pool,
  winnerName,
  phase,
  shuffleStartedAt,
  shuffleEndsAt,
  serverOffsetMs,
}: Props) {
  const names = useMemo(() => {
    const base = pool.length > 0 ? pool : ["Guest", "Friend", "Neighbor", "Joy"];
    // Ensure winner appears in the visual pool without implying selection.
    if (winnerName && !base.includes(winnerName)) return [...base, winnerName];
    return base;
  }, [pool, winnerName]);

  const [display, setDisplay] = useState(names[0] || "…");

  useEffect(() => {
    if (phase === "reveal" || phase === "confirmed") {
      setDisplay(winnerName || display);
      return;
    }
    if (phase !== "shuffle") return;

    let raf = 0;
    let lastSwitch = 0;

    function tick(now: number) {
      const serverNow = Date.now() + serverOffsetMs;
      const total = Math.max(1, shuffleEndsAt - shuffleStartedAt);
      const progress = Math.min(1, Math.max(0, (serverNow - shuffleStartedAt) / total));
      // Interval grows as we approach the end (gradual slowdown).
      const interval = 40 + progress * progress * 420;
      if (now - lastSwitch >= interval) {
        lastSwitch = now;
        if (progress > 0.92 && winnerName) {
          setDisplay(winnerName);
        } else {
          const idx = Math.floor(Math.random() * names.length);
          setDisplay(names[idx] || "…");
        }
      }
      if (progress < 1) {
        raf = requestAnimationFrame(tick);
      } else if (winnerName) {
        setDisplay(winnerName);
      }
    }

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [
    phase,
    names,
    winnerName,
    shuffleStartedAt,
    shuffleEndsAt,
    serverOffsetMs,
    display,
  ]);

  if (phase === "waiting") return null;

  return (
    <div className="raffle-shuffle-frame mx-auto w-full max-w-3xl">
      <div className="raffle-shuffle-window">
        <p
          className={`raffle-shuffle-name ${
            phase === "reveal" || phase === "confirmed" ? "raffle-shuffle-winner" : ""
          }`}
          aria-live="polite"
        >
          {phase === "countdown" ? "Get ready…" : display}
        </p>
      </div>
    </div>
  );
}

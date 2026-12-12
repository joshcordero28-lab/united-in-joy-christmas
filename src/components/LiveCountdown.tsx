"use client";

import { useEffect, useRef, useState } from "react";
import {
  estimatedServerNowMs,
  remainingUntilDeadlineMs,
  wallClockDrifted,
  type ClockSample,
} from "@/lib/server-clock";

type Props = {
  /** ISO server clock from the latest snapshot. */
  serverNow: string;
  /** ISO close time; null when not open. */
  closesAt: string | null;
  /** Remaining ms reported by the server for the same snapshot. */
  remainingMs: number;
  /** Clock sample measured when this snapshot arrived. */
  clock?: ClockSample | null;
  className?: string;
  /** Called once when remaining hits zero (server may already be closed). */
  onExpire?: () => void;
  /** Called when the wall clock jumps away from the monotonic clock. */
  onResync?: () => void;
  /** Optional remaining-time hook for presentation emphasis. Does not change the deadline. */
  onTick?: (remainingMs: number) => void;
};

/**
 * Countdown from the server deadline.
 * Each tick recomputes deadline - estimated server time.
 * A parent re-render does not restart the remaining time.
 */
export function LiveCountdown({
  serverNow,
  closesAt,
  remainingMs,
  clock,
  className,
  onExpire,
  onResync,
  onTick,
}: Props) {
  const [displayMs, setDisplayMs] = useState(() => Math.max(0, remainingMs));
  const expireRef = useRef(onExpire);
  const resyncRef = useRef(onResync);
  const tickRef = useRef(onTick);
  expireRef.current = onExpire;
  resyncRef.current = onResync;
  tickRef.current = onTick;

  useEffect(() => {
    const closesAtMs = closesAt ? new Date(closesAt).getTime() : null;
    const sample: ClockSample = clock ?? {
      offsetMs: new Date(serverNow).getTime() - Date.now(),
      receivedAtMs: Date.now(),
      receivedPerf: typeof performance !== "undefined" ? performance.now() : 0,
      rttMs: 0,
    };

    let expired = false;
    let resyncSent = false;
    const readRemaining = () => {
      const perfNow = typeof performance !== "undefined" ? performance.now() : 0;
      if (!resyncSent && wallClockDrifted(sample, Date.now(), perfNow)) {
        resyncSent = true;
        resyncRef.current?.();
      }
      const serverNowMs = estimatedServerNowMs(sample, perfNow);
      if (closesAtMs != null) return remainingUntilDeadlineMs(closesAtMs, serverNowMs);
      // No deadline: fall back to the server remaining, reduced by monotonic elapsed time.
      const elapsed = Math.max(0, perfNow - sample.receivedPerf);
      return Math.max(0, remainingMs - elapsed);
    };

    const tick = () => {
      const next = readRemaining();
      setDisplayMs(next);
      tickRef.current?.(next);
      if (next <= 0 && !expired) {
        expired = true;
        expireRef.current?.();
      }
    };

    tick();
    const timer = window.setInterval(tick, 250);
    const onVisible = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", tick);
    window.addEventListener("focus", tick);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", tick);
      window.removeEventListener("focus", tick);
    };
  }, [serverNow, closesAt, remainingMs, clock]);

  const totalSec = Math.ceil(displayMs / 1000);
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  const label = `${minutes}:${seconds.toString().padStart(2, "0")}`;

  return (
    <span className={className} aria-live="polite" aria-atomic="true" data-remaining-ms={Math.round(displayMs)}>
      {label}
    </span>
  );
}

export function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

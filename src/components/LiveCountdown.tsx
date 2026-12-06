"use client";

import { useEffect, useState } from "react";

type Props = {
  /** ISO server clock from the latest snapshot. */
  serverNow: string;
  /** ISO close time; null when not open. */
  closesAt: string | null;
  /** Remaining ms reported by the server for the same snapshot. */
  remainingMs: number;
  className?: string;
  /** Called once when local remaining hits zero (server may already be closed). */
  onExpire?: () => void;
};

/**
 * Countdown anchored to server timestamps.
 * Refresh/reconnect never restarts the timer — we recompute from closesAt - serverNow,
 * then tick locally until the next snapshot arrives.
 */
export function LiveCountdown({
  serverNow,
  closesAt,
  remainingMs,
  className,
  onExpire,
}: Props) {
  const [displayMs, setDisplayMs] = useState(() => Math.max(0, remainingMs));

  useEffect(() => {
    const serverRemaining = closesAt
      ? Math.max(0, new Date(closesAt).getTime() - new Date(serverNow).getTime())
      : Math.max(0, remainingMs);
    setDisplayMs(serverRemaining);

    if (serverRemaining <= 0) {
      onExpire?.();
      return;
    }

    const started = Date.now();
    const timer = setInterval(() => {
      const next = Math.max(0, serverRemaining - (Date.now() - started));
      setDisplayMs(next);
      if (next <= 0) {
        clearInterval(timer);
        onExpire?.();
      }
    }, 250);

    return () => clearInterval(timer);
  }, [serverNow, closesAt, remainingMs, onExpire]);

  const totalSec = Math.ceil(displayMs / 1000);
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  const label = `${minutes}:${seconds.toString().padStart(2, "0")}`;

  return (
    <span className={className} aria-live="polite" aria-atomic="true">
      {label}
    </span>
  );
}

export function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

"use client";

import { memo, useCallback, useState } from "react";
import { LiveCountdown } from "@/components/LiveCountdown";
import type { ClockSample } from "@/lib/server-clock";

type Props = {
  serverNow: string;
  closesAt: string | null;
  remainingMs: number;
  clock?: ClockSample | null;
  compact?: boolean;
  onExpire?: () => void;
  onResync?: () => void;
};

/**
 * Hall countdown. Emphasis is local so the QR and leaderboard do not re-render
 * on every tick. Timing still comes from LiveCountdown / the server deadline.
 */
export const ProjectorCountdown = memo(function ProjectorCountdown({
  serverNow,
  closesAt,
  remainingMs,
  clock,
  compact,
  onExpire,
  onResync,
}: Props) {
  const [emphasis, setEmphasis] = useState<"none" | "soon" | "final">("none");

  const onTick = useCallback((ms: number) => {
    const next = ms <= 3000 ? "final" : ms <= 10_000 ? "soon" : "none";
    setEmphasis((prev) => (prev === next ? prev : next));
  }, []);

  return (
    <div
      className={`led-countdown-wrap led-countdown-${emphasis}`}
      data-testid="projector-countdown"
      data-countdown-emphasis={emphasis}
    >
      <p className="led-countdown-label">
        {emphasis === "final" ? "Final 3 seconds" : emphasis === "soon" ? "Final 10 seconds" : "Time remaining"}
      </p>
      <LiveCountdown
        serverNow={serverNow}
        closesAt={closesAt}
        remainingMs={remainingMs}
        clock={clock}
        className={`brand-mark tabular-nums text-[var(--gold-bright)] ${
          compact ? "led-countdown-compact" : "led-countdown"
        }`}
        onExpire={onExpire}
        onResync={onResync}
        onTick={onTick}
      />
    </div>
  );
});

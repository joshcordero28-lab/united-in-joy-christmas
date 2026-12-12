"use client";

import { memo, useCallback, useEffect, useRef, useState } from "react";
import { LedQrPanel } from "@/components/LedQrPanel";
import { ProjectorCountdown } from "@/components/ProjectorCountdown";
import { GoldConfetti } from "@/components/raffle/GoldConfetti";
import { Top3Leaderboard } from "@/components/Top3Leaderboard";
import { projectorQrSvg, projectorVoteDestination } from "@/lib/projector-qr";
import { acceptProjectorSnapshot } from "@/lib/projector-top3";
import { clockOffsetMs, type ClockSample } from "@/lib/server-clock";

type Phase = "waiting" | "open" | "closed";

type Snapshot = {
  publicId: string;
  title: string;
  phase: Phase;
  durationSeconds: number;
  opensAt: string | null;
  closesAt: string | null;
  serverNow: string;
  remainingMs: number;
  choices: { id: string; label: string; sortOrder: number; votes: number }[];
  totalVotes: number;
  result: {
    kind: "winner" | "tie" | "no_votes";
    winners: { id: string; label: string; votes: number }[];
  } | null;
};

/** Faster than 1s so hall updates stay inside the one-second target. */
const POLL_OPEN_MS = 900;
const POLL_IDLE_MS = 2500;

const ProjectorStatus = memo(function ProjectorStatus({
  phase,
  totalVotes,
}: {
  phase: Phase;
  totalVotes: number;
}) {
  const label =
    phase === "waiting"
      ? "Voting will open shortly"
      : phase === "open"
        ? "Voting open"
        : "Voting Closed";
  return (
    <div className="led-status-row" data-testid="projector-status" data-phase={phase}>
      <p className="brand-mark led-status-chip">{label}</p>
      <p className="led-vote-count" data-testid="projector-total-votes">
        {totalVotes} vote{totalVotes === 1 ? "" : "s"} received
      </p>
    </div>
  );
});

export function LiveProjectorClient({ slug }: { slug: string }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [qrSvg, setQrSvg] = useState<string | null>(null);
  const [voteUrl, setVoteUrl] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [clock, setClock] = useState<ClockSample | null>(null);
  const [confetti, setConfetti] = useState(false);
  const snapshotSeq = useRef(0);
  const acceptedRef = useRef<Snapshot | null>(null);
  const confettiFired = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    const seq = ++snapshotSeq.current;
    const requestStartedPerf = performance.now();
    const res = await fetch(`/api/live-voting/${encodeURIComponent(slug)}`, {
      cache: "no-store",
    });
    const responseReceivedPerf = performance.now();
    const responseReceivedAtMs = Date.now();
    if (seq !== snapshotSeq.current) return;
    if (res.status === 404) {
      setNotFound(true);
      return;
    }
    if (!res.ok) return;
    const data = (await res.json()) as Snapshot;
    if (seq !== snapshotSeq.current) return;
    if (!acceptProjectorSnapshot(acceptedRef.current, data)) return;
    acceptedRef.current = data;
    setClock(
      clockOffsetMs({
        serverNowMs: new Date(data.serverNow).getTime(),
        requestStartedPerf,
        responseReceivedPerf,
        responseReceivedAtMs,
      }),
    );
    setSnapshot(data);
    setNotFound(false);
  }, [slug]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const url = projectorVoteDestination(window.location.origin, slug);
    setVoteUrl(url);
    let cancelled = false;
    (async () => {
      const svg = await projectorQrSvg(url);
      if (!cancelled) setQrSvg(svg);
    })();
    return () => {
      cancelled = true;
    };
  }, [slug]);

  useEffect(() => {
    if (!snapshot || notFound) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const interval = snapshot.phase === "open" ? POLL_OPEN_MS : POLL_IDLE_MS;

    function schedule() {
      timer = setTimeout(async () => {
        try {
          await refresh();
        } catch {
          // Keep polling after a dropped request so reconnect can recover.
        }
        if (!cancelled) schedule();
      }, interval);
    }
    schedule();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [snapshot?.phase, notFound, refresh]);

  useEffect(() => {
    const resync = () => {
      if (document.visibilityState === "hidden") return;
      void refresh();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") resync();
    };
    window.addEventListener("online", resync);
    window.addEventListener("pageshow", resync);
    window.addEventListener("focus", resync);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", resync);
      window.removeEventListener("pageshow", resync);
      window.removeEventListener("focus", resync);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  useEffect(() => {
    function onFs() {
      setIsFullscreen(Boolean(document.fullscreenElement));
    }
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const phase = snapshot?.phase || "waiting";
  const confirmedWinner =
    phase === "closed" && snapshot?.result?.kind === "winner" && snapshot.result.winners.length === 1;

  useEffect(() => {
    if (!confirmedWinner || confettiFired.current) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      confettiFired.current = true;
      return;
    }
    confettiFired.current = true;
    setConfetti(true);
    const timer = window.setTimeout(() => setConfetti(false), 2400);
    return () => window.clearTimeout(timer);
  }, [confirmedWinner]);

  async function toggleFullscreen() {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await el.requestFullscreen();
    }
  }

  if (notFound) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--red-deep)] text-[var(--cream)]">
        <p className="brand-mark text-4xl">Poll not found</p>
      </div>
    );
  }

  const showQr = phase !== "closed";

  return (
    <div
      ref={rootRef}
      className="led-stage relative bg-[var(--red-deep)] text-[var(--cream)]"
      data-testid="live-projector"
      data-phase={phase}
      style={{
        backgroundImage:
          "radial-gradient(ellipse 900px 500px at 15% 0%, rgba(232,185,35,0.22), transparent 55%), radial-gradient(ellipse 700px 480px at 40% 100%, rgba(22,91,51,0.35), transparent 50%)",
      }}
    >
      <GoldConfetti active={confetti} maxXRatio={0.58} />
      <header className="led-header">
        <div>
          <p className="led-kicker">United in Joy Christmas 2026 · Live Voting</p>
          <h1 className="brand-mark led-title">{snapshot?.title || "Loading…"}</h1>
        </div>
        <div className="led-controls">
          <button type="button" onClick={() => void toggleFullscreen()}>
            {isFullscreen ? "Exit full screen" : "Full screen"}
          </button>
        </div>
      </header>

      <div className="led-split">
        <section className="led-main led-main-top3">
          <ProjectorStatus phase={phase} totalVotes={snapshot?.totalVotes ?? 0} />

          {phase === "open" && snapshot && (
            <ProjectorCountdown
              serverNow={snapshot.serverNow}
              closesAt={snapshot.closesAt}
              remainingMs={snapshot.remainingMs}
              clock={clock}
              onExpire={() => void refresh()}
              onResync={() => void refresh()}
            />
          )}

          {phase === "closed" && snapshot && (
            <div className="led-final-banner" data-testid="final-results">
              <p className="brand-mark led-result">Final Results</p>
              <p className="led-final-detail">
                {snapshot.result?.kind === "no_votes" && "No votes cast"}
                {snapshot.result?.kind === "tie" &&
                  `Tie: ${snapshot.result.winners.map((w) => w.label).join(" · ")}`}
                {snapshot.result?.kind === "winner" &&
                  `Winner: ${snapshot.result.winners[0]?.label || ""}`}
              </p>
            </div>
          )}

          {snapshot && (
            <Top3Leaderboard
              choices={snapshot.choices}
              totalVotes={snapshot.totalVotes}
              frozen={phase === "closed"}
            />
          )}
        </section>

        {showQr ? (
          <LedQrPanel
            heading="SCAN TO VOTE"
            hint="Point your phone camera at the code"
            svg={qrSvg}
            destination={voteUrl}
          />
        ) : (
          <aside className="led-closed-panel" data-testid="voting-closed">
            <p className="led-qr-heading">Voting Closed</p>
            <p className="led-qr-hint">Final results are shown on the left</p>
          </aside>
        )}
      </div>
    </div>
  );
}

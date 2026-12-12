"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LedQrPanel } from "@/components/LedQrPanel";
import { LiveCountdown } from "@/components/LiveCountdown";
import { LiveVoteBars } from "@/components/LiveVoteBars";
import { projectorQrSvg, projectorVoteDestination } from "@/lib/projector-qr";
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

const POLL_OPEN_MS = 1200;
const POLL_IDLE_MS = 2500;

export function LiveProjectorClient({ slug }: { slug: string }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [qrSvg, setQrSvg] = useState<string | null>(null);
  const [voteUrl, setVoteUrl] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [clock, setClock] = useState<ClockSample | null>(null);
  const snapshotSeq = useRef(0);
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

  const phase = snapshot?.phase || "waiting";
  const highlightIds =
    phase === "closed" && snapshot?.result && snapshot.result.kind !== "no_votes"
      ? snapshot.result.winners.map((w) => w.id)
      : [];
  const showQr = phase !== "closed";
  const manyChoices = (snapshot?.choices.length || 0) > 8;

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
      <header className="led-header">
        <div>
          <p className="led-kicker">Live Voting</p>
          <h1 className="brand-mark led-title">{snapshot?.title || "Loading…"}</h1>
        </div>
        <div className="led-controls">
          <button type="button" onClick={() => void toggleFullscreen()}>
            {isFullscreen ? "Exit full screen" : "Full screen"}
          </button>
        </div>
      </header>

      <div className="led-split">
        <section className={`led-main${manyChoices ? " led-main-many" : ""}`}>
          {phase === "waiting" && (
            <p className="brand-mark led-status">Voting will open shortly</p>
          )}

          {phase === "open" && snapshot && (
            <div>
              <div
                className={`${
                  manyChoices ? "mb-2" : "mb-[clamp(0.6rem,1.6vh,1.6rem)]"
                } flex flex-wrap items-end gap-3`}
              >
                <p className="led-countdown-label">Time remaining</p>
                <LiveCountdown
                  serverNow={snapshot.serverNow}
                  closesAt={snapshot.closesAt}
                  remainingMs={snapshot.remainingMs}
                  clock={clock}
                  className={`brand-mark tabular-nums text-[var(--gold-bright)] ${
                    manyChoices ? "led-countdown-compact" : "led-countdown"
                  }`}
                  onExpire={() => void refresh()}
                  onResync={() => void refresh()}
                />
              </div>
              <LiveVoteBars choices={snapshot.choices} large led />
              <p className="led-vote-count">
                {snapshot.totalVotes} vote{snapshot.totalVotes === 1 ? "" : "s"} counted
              </p>
            </div>
          )}

          {phase === "closed" && snapshot && (
            <div>
              <p className="brand-mark led-result">
                {snapshot.result?.kind === "no_votes" && "No votes cast"}
                {snapshot.result?.kind === "tie" && "Tie"}
                {snapshot.result?.kind === "winner" &&
                  `Winner: ${snapshot.result.winners[0]?.label || ""}`}
              </p>
              {snapshot.result?.kind === "winner" && (
                <p className="mt-2 text-[clamp(1.1rem,1.8vw,2rem)] font-extrabold text-[var(--cream)]">
                  {snapshot.result.winners[0]?.votes ?? 0} votes
                </p>
              )}
              {snapshot.result?.kind === "tie" && (
                <p className="mt-2 text-[clamp(1rem,1.5vw,1.6rem)] text-[var(--cream)]">
                  {snapshot.result.winners
                    .map((w) => `${w.label} (${w.votes})`)
                    .join(" · ")}
                </p>
              )}
              <div className="mt-[clamp(0.6rem,1.8vh,1.6rem)]">
                <LiveVoteBars
                  choices={snapshot.choices}
                  highlightIds={highlightIds}
                  large
                  led
                />
              </div>
            </div>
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
            <p className="led-qr-hint">Results are shown on the left</p>
          </aside>
        )}
      </div>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LiveCountdown } from "@/components/LiveCountdown";
import { LiveVoteBars } from "@/components/LiveVoteBars";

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
  const [qr, setQr] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const voteUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/live-vote/${encodeURIComponent(slug)}`
      : "";

  const refresh = useCallback(async () => {
    const res = await fetch(`/api/live-voting/${encodeURIComponent(slug)}`, {
      cache: "no-store",
    });
    if (res.status === 404) {
      setNotFound(true);
      return;
    }
    if (!res.ok) return;
    setSnapshot((await res.json()) as Snapshot);
    setNotFound(false);
  }, [slug]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!voteUrl) return;
    let cancelled = false;
    (async () => {
      const { qrDataUrl } = await import("@/lib/tickets");
      const dataUrl = await qrDataUrl(voteUrl);
      if (!cancelled) setQr(dataUrl);
    })();
    return () => {
      cancelled = true;
    };
  }, [voteUrl]);

  useEffect(() => {
    if (!snapshot || notFound) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const interval = snapshot.phase === "open" ? POLL_OPEN_MS : POLL_IDLE_MS;

    function schedule() {
      timer = setTimeout(async () => {
        await refresh();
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

  return (
    <div
      ref={rootRef}
      className="relative min-h-screen overflow-hidden bg-[var(--red-deep)] text-[var(--cream)]"
      style={{
        backgroundImage:
          "radial-gradient(ellipse 900px 500px at 15% 0%, rgba(232,185,35,0.22), transparent 55%), radial-gradient(ellipse 700px 480px at 90% 100%, rgba(22,91,51,0.35), transparent 50%)",
      }}
    >
      <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-6 py-8 md:px-10 md:py-10">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-extrabold tracking-[0.2em] text-[var(--gold)] uppercase">
              Live Voting
            </p>
            <h1 className="brand-mark mt-2 text-4xl leading-tight md:text-6xl lg:text-7xl">
              {snapshot?.title || "Loading…"}
            </h1>
          </div>
          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className="rounded-full border border-white/25 bg-black/25 px-4 py-2 text-sm font-extrabold text-[var(--cream)] backdrop-blur"
          >
            {isFullscreen ? "Exit full screen" : "Full screen"}
          </button>
        </div>

        <div className="mt-8 grid flex-1 gap-8 lg:grid-cols-[minmax(220px,280px)_1fr] lg:items-center">
          <div className="mx-auto w-full max-w-xs text-center">
            {qr ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={qr}
                alt="Scan to vote QR code"
                className="mx-auto w-full rounded-2xl bg-white p-3 shadow-2xl"
              />
            ) : (
              <div className="aspect-square animate-pulse rounded-2xl bg-white/10" />
            )}
            <p className="mt-4 text-xl font-extrabold text-[var(--gold-bright)] md:text-2xl">
              Scan to vote
            </p>
          </div>

          <div>
            {phase === "waiting" && (
              <p className="brand-mark text-3xl text-[var(--gold-soft)] md:text-5xl">
                Voting will open shortly
              </p>
            )}

            {phase === "open" && snapshot && (
              <div>
                <div className="mb-8 flex flex-wrap items-end gap-4">
                  <p className="text-lg font-extrabold tracking-wide text-[var(--gold)] uppercase">
                    Time remaining
                  </p>
                  <LiveCountdown
                    serverNow={snapshot.serverNow}
                    closesAt={snapshot.closesAt}
                    remainingMs={snapshot.remainingMs}
                    className="brand-mark text-6xl tabular-nums text-[var(--gold-bright)] md:text-8xl"
                    onExpire={() => void refresh()}
                  />
                </div>
                <LiveVoteBars choices={snapshot.choices} large />
                <p className="mt-6 text-lg text-white/70">
                  {snapshot.totalVotes} vote{snapshot.totalVotes === 1 ? "" : "s"} counted
                </p>
              </div>
            )}

            {phase === "closed" && snapshot && (
              <div>
                <p className="brand-mark text-4xl text-[var(--gold-bright)] md:text-5xl">
                  {snapshot.result?.kind === "no_votes" && "No votes cast"}
                  {snapshot.result?.kind === "tie" && "Tie"}
                  {snapshot.result?.kind === "winner" &&
                    `Winner: ${snapshot.result.winners[0]?.label || ""}`}
                </p>
                {snapshot.result?.kind === "winner" && (
                  <p className="mt-2 text-2xl font-extrabold text-[var(--cream)]">
                    {snapshot.result.winners[0]?.votes ?? 0} votes
                  </p>
                )}
                {snapshot.result?.kind === "tie" && (
                  <p className="mt-2 text-xl text-[var(--cream)]">
                    {snapshot.result.winners
                      .map((w) => `${w.label} (${w.votes})`)
                      .join(" · ")}
                  </p>
                )}
                <div className="mt-8">
                  <LiveVoteBars
                    choices={snapshot.choices}
                    highlightIds={highlightIds}
                    large
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LedQrPanel } from "@/components/LedQrPanel";
import { ChristmasLights } from "@/components/raffle/ChristmasLights";
import { GoldConfetti } from "@/components/raffle/GoldConfetti";
import { NameShuffle } from "@/components/raffle/NameShuffle";
import { Sparkles } from "@/components/Sparkles";
import { projectorQrSvg, projectorRaffleDestination } from "@/lib/projector-qr";

type Phase = "waiting" | "countdown" | "shuffle" | "reveal" | "confirmed";

type Snapshot = {
  serverNow: string;
  phase: Phase;
  eligibleCount: number;
  shuffleNames: string[];
  currentPrize: {
    id: string;
    name: string;
    description: string | null;
    imageDataUrl: string | null;
    quantity: number;
    remaining: number;
  } | null;
  activeDraw: {
    id: string;
    status: string;
    phase: Phase;
    prize: {
      id: string;
      name: string;
      imageDataUrl: string | null;
    };
    winnerDisplayName: string | null;
    eligibleCount: number;
    startedAt: string;
    countdownEndsAt: string;
    shuffleEndsAt: string;
    revealAt: string;
    confirmedAt: string | null;
  } | null;
  previousWinners: {
    displayName: string;
    prizeName: string;
    prizeImageDataUrl: string | null;
    claimed: boolean;
    confirmedAt: string;
  }[];
  brand: { eventName: string; yearLabel: string };
};

const POLL_ACTIVE_MS = 800;
const POLL_IDLE_MS = 2200;

function useServerOffset(serverNow: string | null) {
  return useMemo(() => {
    if (!serverNow) return 0;
    return new Date(serverNow).getTime() - Date.now();
  }, [serverNow]);
}

function CountdownDigit({
  endsAt,
  serverOffsetMs,
}: {
  endsAt: number;
  serverOffsetMs: number;
}) {
  const [n, setN] = useState(3);
  useEffect(() => {
    const tick = () => {
      const remaining = endsAt - (Date.now() + serverOffsetMs);
      setN(Math.max(1, Math.ceil(remaining / 1000)));
    };
    tick();
    const id = setInterval(tick, 100);
    return () => clearInterval(id);
  }, [endsAt, serverOffsetMs]);
  return <span className="raffle-countdown-digit">{n}</span>;
}

export function RaffleLiveClient() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [qrSvg, setQrSvg] = useState<string | null>(null);
  const [raffleUrl, setRaffleUrl] = useState("");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [soundOn, setSoundOn] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const celebratedDrawRef = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    const res = await fetch("/api/raffle/live", { cache: "no-store" });
    if (!res.ok) return;
    setSnapshot((await res.json()) as Snapshot);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const url = projectorRaffleDestination(window.location.origin, "/raffle/live");
    setRaffleUrl(url);
    let cancelled = false;
    (async () => {
      const svg = await projectorQrSvg(url);
      if (!cancelled) setQrSvg(svg);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const phase = snapshot?.activeDraw?.phase || snapshot?.phase || "waiting";
  const serverOffsetMs = useServerOffset(snapshot?.serverNow ?? null);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const interval =
      phase === "countdown" || phase === "shuffle" ? POLL_ACTIVE_MS : POLL_IDLE_MS;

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
  }, [phase, refresh]);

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
    if (document.fullscreenElement) await document.exitFullscreen();
    else await el.requestFullscreen();
  }

  function playVictoryTone() {
    if (!soundOn) return;
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const ctx = audioCtxRef.current || new Ctx();
      audioCtxRef.current = ctx;
      void ctx.resume();
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.value = freq;
        gain.gain.value = 0.0001;
        osc.connect(gain);
        gain.connect(ctx.destination);
        const t0 = ctx.currentTime + i * 0.12;
        gain.gain.exponentialRampToValueAtTime(0.08, t0 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.35);
        osc.start(t0);
        osc.stop(t0 + 0.4);
      });
    } catch {
      /* ignore — browsers may block without gesture */
    }
  }

  const showWin =
    (phase === "reveal" || phase === "confirmed") &&
    Boolean(snapshot?.activeDraw?.winnerDisplayName);

  useEffect(() => {
    const drawId = snapshot?.activeDraw?.id;
    if (!showWin || !drawId) return;
    if (celebratedDrawRef.current === drawId) return;
    celebratedDrawRef.current = drawId;
    playVictoryTone();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showWin, snapshot?.activeDraw?.id, soundOn]);

  const prize = snapshot?.activeDraw?.prize || snapshot?.currentPrize;
  const countdownEnds = snapshot?.activeDraw
    ? new Date(snapshot.activeDraw.countdownEndsAt).getTime()
    : 0;
  const shuffleStart = snapshot?.activeDraw
    ? new Date(snapshot.activeDraw.countdownEndsAt).getTime()
    : 0;
  const shuffleEnd = snapshot?.activeDraw
    ? new Date(snapshot.activeDraw.shuffleEndsAt).getTime()
    : 0;

  return (
    <div
      ref={rootRef}
      className="led-stage raffle-stage relative text-[var(--cream)]"
      data-testid="raffle-live"
      data-phase={phase}
      style={{
        background:
          "radial-gradient(ellipse 1000px 560px at 20% -10%, rgba(232,185,35,0.28), transparent 55%), radial-gradient(ellipse 800px 520px at 40% 10%, rgba(22,91,51,0.45), transparent 50%), radial-gradient(ellipse 700px 480px at 30% 120%, rgba(178,0,0,0.35), transparent 55%), linear-gradient(165deg, #0f3d24 0%, #165b33 35%, #5a0010 70%, #8a0000 100%)",
      }}
    >
      <ChristmasLights />
      <Sparkles side="left" />
      <GoldConfetti active={showWin} maxXRatio={0.58} />

      <header className="led-header relative z-20">
        <div>
          <p className="led-kicker">United in Joy Christmas 2026</p>
          <h1 className="brand-mark led-title text-[var(--cream)]">Live Grand Raffle</h1>
        </div>
        <div className="led-controls">
          <button
            type="button"
            onClick={() => {
              setSoundOn((v) => !v);
              // Unlock audio on gesture.
              try {
                const Ctx =
                  window.AudioContext ||
                  (window as unknown as { webkitAudioContext: typeof AudioContext })
                    .webkitAudioContext;
                const ctx = audioCtxRef.current || new Ctx();
                audioCtxRef.current = ctx;
                void ctx.resume();
              } catch {
                /* ignore */
              }
            }}
          >
            Sound {soundOn ? "On" : "Off"}
          </button>
          <button type="button" onClick={() => void toggleFullscreen()}>
            {isFullscreen ? "Exit full screen" : "Full screen"}
          </button>
        </div>
      </header>

      <div className="led-split relative z-20">
        <section className="led-main items-center text-center">
          <div className="flex w-full flex-col items-center justify-center gap-[clamp(0.45rem,1.4vh,1.2rem)]">
          {prize && (
            <div className="raffle-prize-banner">
              {prize.imageDataUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={prize.imageDataUrl}
                  alt=""
                  className="raffle-prize-image"
                />
              )}
              <div>
                <p className="text-sm font-extrabold tracking-[0.18em] text-[var(--gold)] uppercase">
                  Now drawing
                </p>
                <p className="brand-mark mt-1 text-2xl md:text-4xl">{prize.name}</p>
                <p className="mt-1 text-sm text-[var(--cream)]/80">
                  {snapshot?.eligibleCount ?? 0} eligible guests
                </p>
              </div>
            </div>
          )}

          {phase === "waiting" && (
            <div className="raffle-waiting">
              <p className="script-mark text-4xl text-[var(--gold-soft)] md:text-6xl">
                Please stand by
              </p>
              <p className="led-raffle-copy mt-3">
                The next prize draw will begin shortly. Scan the code on the right or
                keep this page open — no login needed.
              </p>
            </div>
          )}

          {phase === "countdown" && snapshot?.activeDraw && (
            <div className="raffle-countdown-wrap">
              <p className="mb-2 text-sm font-extrabold tracking-[0.2em] text-[var(--gold)] uppercase">
                Drawing in
              </p>
              <CountdownDigit endsAt={countdownEnds} serverOffsetMs={serverOffsetMs} />
            </div>
          )}

          {(phase === "countdown" || phase === "shuffle") && snapshot?.activeDraw && (
              <NameShuffle
                pool={snapshot.shuffleNames || []}
                winnerName={snapshot.activeDraw.winnerDisplayName}
                phase={phase}
                shuffleStartedAt={shuffleStart}
                shuffleEndsAt={shuffleEnd}
                serverOffsetMs={serverOffsetMs}
              />
            )}

          {showWin && snapshot?.activeDraw && (
            <div className="raffle-congrats">
              <p className="text-sm font-extrabold tracking-[0.25em] text-[var(--gold)] uppercase md:text-base">
                Congratulations!
              </p>
              <p className="brand-mark mt-2 text-4xl text-[var(--gold-bright)] md:text-6xl lg:text-7xl">
                {snapshot.activeDraw.winnerDisplayName}
              </p>
              <p className="mt-4 text-lg text-[var(--cream)]/90 md:text-2xl">You won:</p>
              <p className="brand-mark mt-1 text-3xl md:text-5xl">
                {snapshot.activeDraw.prize.name}
              </p>
              {snapshot.activeDraw.prize.imageDataUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={snapshot.activeDraw.prize.imageDataUrl}
                  alt=""
                  className="raffle-prize-image-lg mx-auto mt-4"
                />
              )}
              <p className="mt-6 text-xs tracking-[0.18em] text-[var(--gold-soft)] uppercase">
                United in Joy Christmas 2026
              </p>
            </div>
          )}
          </div>

          {snapshot && snapshot.previousWinners.length > 0 && phase === "waiting" && (
            <div className="led-winners w-full">
              <p className="text-[clamp(0.7rem,1vw,1.1rem)] font-extrabold tracking-[0.18em] text-[var(--gold)] uppercase">
                Previous winners
              </p>
              <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                {snapshot.previousWinners.slice(0, 6).map((w, i) => (
                  <li
                    key={`${w.displayName}-${w.prizeName}-${i}`}
                    className="rounded-xl bg-black/20 px-3 py-2 text-left"
                  >
                    <span className="font-extrabold text-[var(--gold-soft)]">
                      {w.displayName}
                    </span>
                    <span className="text-[var(--cream)]/75"> — {w.prizeName}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <LedQrPanel
          heading="SCAN TO WATCH"
          hint="Open the live raffle on your phone"
          svg={qrSvg}
          destination={raffleUrl}
        />
      </div>
    </div>
  );
}

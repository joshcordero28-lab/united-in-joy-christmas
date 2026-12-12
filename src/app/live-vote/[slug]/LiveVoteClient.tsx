"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { ClientSiteHeader } from "@/components/ClientSiteHeader";
import { SiteFooter } from "@/components/SiteFooter";
import { LiveCountdown } from "@/components/LiveCountdown";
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

type MeState = {
  ready: boolean;
  verified: boolean;
  fullName: string | null;
  myVote: { choiceId: string; createdAt: string } | null;
};

const POLL_OPEN_MS = 1500;
const POLL_IDLE_MS = 3000;

export function LiveVoteClient({ slug }: { slug: string }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [me, setMe] = useState<MeState>({
    ready: false,
    verified: false,
    fullName: null,
    myVote: null,
  });
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [clock, setClock] = useState<ClockSample | null>(null);
  const snapshotSeq = useRef(0);

  const refreshSnapshot = useCallback(async () => {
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
    if (data.publicId && data.publicId !== slug && slug !== data.publicId) {
      // Slug may be the internal id; the snapshot publicId is the poll key.
    }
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

  const refreshMe = useCallback(async () => {
    const res = await fetch(`/api/live-voting/${encodeURIComponent(slug)}/auth`, {
      cache: "no-store",
    });
    if (!res.ok) return;
    const data = (await res.json()) as MeState;
    setMe({
      ready: Boolean(data.ready),
      verified: Boolean(data.verified),
      fullName: data.fullName ?? null,
      myVote: data.myVote ?? null,
    });
    if (data.myVote?.choiceId) {
      setSelected(data.myVote.choiceId);
      setMessage("Your vote has been counted.");
    }
  }, [slug]);

  useEffect(() => {
    void refreshSnapshot();
    void refreshMe();
  }, [refreshSnapshot, refreshMe]);

  useEffect(() => {
    if (!snapshot || notFound) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const interval = snapshot.phase === "open" ? POLL_OPEN_MS : POLL_IDLE_MS;

    function schedule() {
      timer = setTimeout(async () => {
        if (document.visibilityState === "visible") {
          try {
            await refreshSnapshot();
          } catch {
            // Keep polling after a dropped request so reconnect can recover.
          }
        }
        if (!cancelled) schedule();
      }, interval);
    }

    schedule();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [snapshot?.phase, snapshot?.serverNow, notFound, refreshSnapshot]);

  useEffect(() => {
    const resync = () => {
      if (document.visibilityState === "hidden") return;
      void refreshSnapshot();
      void refreshMe();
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
  }, [refreshSnapshot, refreshMe]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!selected || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/live-voting/${encodeURIComponent(slug)}/vote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ choiceId: selected }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : "Vote failed.");
        if (res.status === 409) {
          setMessage("Your vote has been counted.");
          await refreshMe();
        }
        await refreshSnapshot();
        return;
      }
      setMessage("Your vote has been counted.");
      setMe((prev) => ({
        ...prev,
        myVote: { choiceId: selected, createdAt: new Date().toISOString() },
      }));
      await refreshSnapshot();
    } catch {
      setError("Vote failed. Check the connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (notFound) {
    return (
      <div className="page-shell">
        <ClientSiteHeader />
        <main className="mx-auto max-w-lg px-4 py-16 text-center">
          <h1 className="brand-mark text-3xl text-[var(--red)]">Poll not found</h1>
          <p className="mt-3 text-[var(--ink-soft)]">
            This live voting link is invalid or no longer available.
          </p>
        </main>
        <SiteFooter />
      </div>
    );
  }

  const phase = snapshot?.phase || "waiting";
  const alreadyVoted = Boolean(me.myVote);
  const votingLocked = phase !== "open" || alreadyVoted;

  return (
    <div className="page-shell">
      <ClientSiteHeader />
      <main className="mx-auto max-w-lg px-4 py-8 pb-28">
        <p className="text-sm font-extrabold tracking-wide text-[var(--green)]">
          Live Voting
        </p>
        <h1 className="brand-mark mt-1 text-4xl text-[var(--red)]">
          {snapshot?.title || "Loading…"}
        </h1>

        {phase === "waiting" && (
          <div className="panel mt-6 animate-rise p-6 text-center">
            <p className="text-xl font-extrabold text-[var(--green-deep)]">
              Voting will open shortly.
            </p>
            <p className="mt-2 text-sm text-[var(--ink-soft)]">
              Keep this page open — it updates automatically when the round starts.
            </p>
          </div>
        )}

        {phase === "open" && snapshot && (
          <div className="panel mt-6 animate-rise p-5">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-extrabold text-[var(--green)]">Time remaining</p>
              <LiveCountdown
                serverNow={snapshot.serverNow}
                closesAt={snapshot.closesAt}
                remainingMs={snapshot.remainingMs}
                clock={clock}
                className="brand-mark text-3xl tabular-nums text-[var(--red)]"
                onExpire={() => void refreshSnapshot()}
                onResync={() => void refreshSnapshot()}
              />
            </div>

            <form className="mt-5 space-y-4" onSubmit={onSubmit}>
              {me.verified && me.fullName && (
                <p className="text-sm text-[var(--ink-soft)]">
                  Signed in as <strong>{me.fullName}</strong>
                </p>
              )}
              <fieldset
                disabled={votingLocked}
                className={`space-y-1.5 ${
                  snapshot.choices.length > 8
                    ? "max-h-[min(28rem,52vh)] overflow-y-auto overscroll-contain pr-1"
                    : ""
                }`}
              >
                <legend className="sr-only">Choices</legend>
                {snapshot.choices.map((c, index) => (
                  <label
                    key={c.id}
                    className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 ${
                      snapshot.choices.length > 8 ? "py-2" : "py-3"
                    } ${
                      selected === c.id
                        ? "border-[var(--gold)] bg-[var(--cream-deep)]"
                        : "border-[var(--red)]/10 bg-white"
                    } ${votingLocked ? "opacity-70" : ""}`}
                  >
                    <input
                      type="radio"
                      name="choice"
                      value={c.id}
                      checked={selected === c.id}
                      onChange={() => setSelected(c.id)}
                      disabled={votingLocked}
                    />
                    <span className="w-6 shrink-0 text-xs font-extrabold tabular-nums text-[var(--ink-soft)]">
                      {index + 1}.
                    </span>
                    <span className="font-extrabold text-[var(--ink)]">{c.label}</span>
                  </label>
                ))}
              </fieldset>
              <div className="sticky bottom-3 z-10 rounded-2xl bg-[var(--cream)]/95 p-2 shadow-[0_-8px_24px_rgba(0,0,0,0.06)] backdrop-blur-sm">
                <button
                  type="submit"
                  className="btn btn-primary w-full"
                  disabled={votingLocked || !selected || submitting}
                >
                  {alreadyVoted ? "Vote submitted" : submitting ? "Submitting…" : "Submit Vote"}
                </button>
              </div>
            </form>
          </div>
        )}

        {phase === "closed" && (
          <div className="panel mt-6 animate-rise p-6 text-center">
            <p className="text-2xl font-extrabold text-[var(--red)]">Voting closed</p>
            {alreadyVoted || message === "Your vote has been counted." ? (
              <p className="mt-2 text-[var(--green-deep)]">Your vote has been counted.</p>
            ) : (
              <p className="mt-2 text-sm text-[var(--ink-soft)]">
                This round is finished. Watch the projector for results.
              </p>
            )}
          </div>
        )}

        {message && (
          <p className="mt-4 text-center font-extrabold text-[var(--green-deep)]" role="status">
            {message}
          </p>
        )}
        {error && (
          <p className="mt-3 text-center text-sm font-semibold text-[var(--red)]" role="alert">
            {error}
          </p>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

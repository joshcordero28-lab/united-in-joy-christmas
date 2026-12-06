"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { ClientSiteHeader } from "@/components/ClientSiteHeader";
import { SiteFooter } from "@/components/SiteFooter";
import { LiveCountdown } from "@/components/LiveCountdown";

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

type AuthState = {
  authenticated: boolean;
  fullName?: string;
  myVote?: { choiceId: string; createdAt: string } | null;
};

const POLL_OPEN_MS = 1500;
const POLL_IDLE_MS = 3000;

export function LiveVoteClient({ slug }: { slug: string }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [auth, setAuth] = useState<AuthState>({ authenticated: false });
  const [guestCode, setGuestCode] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [notFound, setNotFound] = useState(false);

  const refreshSnapshot = useCallback(async () => {
    const res = await fetch(`/api/live-voting/${encodeURIComponent(slug)}`, {
      cache: "no-store",
    });
    if (res.status === 404) {
      setNotFound(true);
      return;
    }
    if (!res.ok) return;
    const data = (await res.json()) as Snapshot;
    setSnapshot(data);
    setNotFound(false);
  }, [slug]);

  const refreshAuth = useCallback(async () => {
    const res = await fetch(`/api/live-voting/${encodeURIComponent(slug)}/auth`, {
      cache: "no-store",
    });
    if (!res.ok) {
      setAuth({ authenticated: false });
      return;
    }
    const data = (await res.json()) as AuthState & {
      myVote?: { choiceId: string; createdAt: string } | null;
    };
    setAuth({
      authenticated: Boolean(data.authenticated),
      fullName: data.fullName,
      myVote: data.myVote ?? null,
    });
    if (data.myVote?.choiceId) {
      setSelected(data.myVote.choiceId);
      setMessage("Your vote has been counted.");
    }
  }, [slug]);

  useEffect(() => {
    const stored = localStorage.getItem("uilc_ticket_token") || "";
    if (stored) setGuestCode(stored);
    void refreshSnapshot();
    void refreshAuth();
  }, [refreshSnapshot, refreshAuth]);

  useEffect(() => {
    if (!snapshot || notFound) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const interval =
      snapshot.phase === "open" ? POLL_OPEN_MS : POLL_IDLE_MS;

    function schedule() {
      timer = setTimeout(async () => {
        if (document.visibilityState === "visible") {
          await refreshSnapshot();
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

  async function onLogin(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/live-voting/${encodeURIComponent(slug)}/auth`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ guestCode: guestCode.trim() }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(typeof data.error === "string" ? data.error : "Login failed.");
      return;
    }
    if (guestCode.trim().length >= 16) {
      localStorage.setItem("uilc_ticket_token", guestCode.trim());
    }
    setAuth({
      authenticated: true,
      fullName: data.fullName,
      myVote: data.myVote ?? null,
    });
    if (data.myVote?.choiceId) {
      setSelected(data.myVote.choiceId);
      setMessage("Your vote has been counted.");
    } else {
      setMessage(`Signed in as ${data.fullName}.`);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!selected || !auth.authenticated) return;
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
          await refreshAuth();
        }
        await refreshSnapshot();
        return;
      }
      setMessage("Your vote has been counted.");
      setAuth((prev) => ({
        ...prev,
        myVote: { choiceId: selected, createdAt: new Date().toISOString() },
      }));
      await refreshSnapshot();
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
  const alreadyVoted = Boolean(auth.myVote);
  const votingLocked = phase !== "open" || alreadyVoted;

  return (
    <div className="page-shell">
      <ClientSiteHeader />
      <main className="mx-auto max-w-lg px-4 py-8">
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
                className="brand-mark text-3xl tabular-nums text-[var(--red)]"
                onExpire={() => void refreshSnapshot()}
              />
            </div>

            {!auth.authenticated ? (
              <form className="mt-5 space-y-3" onSubmit={onLogin}>
                <label className="block text-sm font-extrabold text-[var(--ink)]">
                  Private Guest Code
                  <input
                    className="mt-1 w-full rounded-xl border border-[var(--red)]/15 bg-white px-3 py-3"
                    value={guestCode}
                    onChange={(e) => setGuestCode(e.target.value)}
                    placeholder="Enter your private guest code"
                    autoComplete="off"
                    required
                  />
                </label>
                <button type="submit" className="btn btn-primary w-full">
                  Continue
                </button>
              </form>
            ) : (
              <form className="mt-5 space-y-4" onSubmit={onSubmit}>
                <p className="text-sm text-[var(--ink-soft)]">
                  Voting as <strong>{auth.fullName}</strong>
                </p>
                <fieldset disabled={votingLocked} className="space-y-2">
                  <legend className="sr-only">Choices</legend>
                  {snapshot.choices.map((c) => (
                    <label
                      key={c.id}
                      className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-3 ${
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
                      <span className="font-extrabold text-[var(--ink)]">{c.label}</span>
                    </label>
                  ))}
                </fieldset>
                <button
                  type="submit"
                  className="btn btn-primary w-full"
                  disabled={votingLocked || !selected || submitting}
                >
                  {alreadyVoted ? "Vote submitted" : submitting ? "Submitting…" : "Submit Vote"}
                </button>
              </form>
            )}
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

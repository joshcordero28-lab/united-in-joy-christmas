"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { formatDuration, LiveCountdown } from "@/components/LiveCountdown";
import { GuideHelpLink } from "@/components/guide/GuideHelpLink";
import { SaveQrButton } from "@/components/SaveQrButton";
import { DELETE_POLL_CONFIRM } from "@/lib/live-voting-copy";
import { clockOffsetMs, type ClockSample } from "@/lib/server-clock";

type ChoiceView = {
  id: string;
  label: string;
  sortOrder: number;
  votes: number;
};

type PollView = {
  id: string;
  publicId: string;
  title: string;
  status: "DRAFT" | "OPEN" | "CLOSED";
  phase: "draft" | "waiting" | "open" | "closed";
  durationSeconds: number;
  opensAt: string | null;
  closesAt: string | null;
  serverNow: string;
  remainingMs: number;
  choices: ChoiceView[];
  totalVotes: number;
  votePath?: string;
  projectorPath?: string;
  voteUrl: string;
  projectorUrl: string;
  result: {
    kind: "winner" | "tie" | "no_votes";
    winners: { id: string; label: string; votes: number }[];
  } | null;
};

/** Prefer the browser origin so Open/QR always hit this host, not a stale APP_BASE_URL. */
function guestLinks(poll: PollView) {
  const origin =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin.replace(/\/$/, "")
      : "";
  const votePath = poll.votePath || `/live-vote/${encodeURIComponent(poll.publicId)}`;
  const projectorPath =
    poll.projectorPath || `${votePath.replace(/\/$/, "")}/projector`;
  // Prefer same-origin absolute URLs for display/QR/copy. Paths power Open buttons
  // so a scheme-less APP_BASE_URL can never become `/host/live-vote/...`.
  if (!origin) {
    return {
      votePath,
      projectorPath,
      voteUrl: poll.voteUrl,
      projectorUrl: poll.projectorUrl,
    };
  }
  return {
    votePath,
    projectorPath,
    voteUrl: `${origin}${votePath}`,
    projectorUrl: `${origin}${projectorPath}`,
  };
}

type DraftChoice = { key: string; id?: string; label: string };

function minutesSeconds(total: number) {
  return {
    minutes: Math.floor(total / 60),
    seconds: total % 60,
  };
}

export function LiveVotingOrganizerPanel({
  onMessage,
  onError,
}: {
  onMessage: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const [polls, setPolls] = useState<PollView[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [minutes, setMinutes] = useState(1);
  const [seconds, setSeconds] = useState(0);
  const [choices, setChoices] = useState<DraftChoice[]>([
    { key: "c1", label: "" },
    { key: "c2", label: "" },
  ]);
  const [qr, setQr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);
  // Dashboard refreshes recreate onError/onMessage and reload this panel.
  // Keep a New poll draft from being replaced by the first saved poll.
  const composingNewPoll = useRef(false);
  const editorDirty = useRef(false);

  const selected = polls.find((p) => p.id === selectedId) || null;
  const [clock, setClock] = useState<ClockSample | null>(null);
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;

  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    const requestStartedPerf = performance.now();
    const res = await fetch("/api/organizer/live-voting", { cache: "no-store" });
    const responseReceivedPerf = performance.now();
    const responseReceivedAtMs = Date.now();
    if (seq !== loadSeq.current) return;
    if (!res.ok) {
      if (res.status === 403) onError("Organizer only.");
      return;
    }
    const data = await res.json();
    if (seq !== loadSeq.current) return;
    const next = (data.polls || []) as PollView[];
    const selectedNow = next.find((p) => p.id === selectedIdRef.current) || next[0];
    if (selectedNow?.serverNow) {
      setClock(
        clockOffsetMs({
          serverNowMs: new Date(selectedNow.serverNow).getTime(),
          requestStartedPerf,
          responseReceivedPerf,
          responseReceivedAtMs,
        }),
      );
    }
    setPolls(next);
    setSelectedId((prev) => {
      if (composingNewPoll.current) return null;
      if (prev && next.some((p) => p.id === prev)) return prev;
      return next[0]?.id ?? null;
    });
  }, [onError]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const poll = polls.find((p) => p.id === selectedId) || null;
    if (!poll) {
      if (selectedId === null) {
        // Keep "New poll" form state; don't wipe while user is typing a create form.
        setQr(null);
      }
      return;
    }
    // A list refresh must not replace unsaved edits on the poll already open.
    if (editorDirty.current) return;
    setTitle(poll.title);
    const ms = minutesSeconds(poll.durationSeconds);
    setMinutes(ms.minutes);
    setSeconds(ms.seconds);
    setChoices(
      poll.choices.length
        ? poll.choices.map((c) => ({
            key: c.id,
            id: c.id,
            label: c.label,
          }))
        : [
            { key: "c1", label: "" },
            { key: "c2", label: "" },
          ],
    );
    // Sync editor fields when the selected poll changes (not on every live tally refresh).
    // eslint-disable-next-line react-hooks/exhaustive-deps -- selectedId-driven sync only
  }, [selectedId]);

  useEffect(() => {
    if (!selected?.publicId) {
      setQr(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const { qrDataUrl } = await import("@/lib/tickets");
      const { voteUrl } = guestLinks(selected);
      const dataUrl = await qrDataUrl(voteUrl);
      if (!cancelled) setQr(dataUrl);
    })();
    return () => {
      cancelled = true;
    };
  }, [selected?.publicId, selected?.votePath, selected?.voteUrl]);

  useEffect(() => {
    if (!selected || (selected.phase !== "open" && selected.phase !== "waiting")) return;
    const timer = setInterval(() => {
      void load();
    }, selected.phase === "open" ? 2000 : 4000);
    return () => clearInterval(timer);
  }, [selected?.id, selected?.phase, load]);

  useEffect(() => {
    const resync = () => {
      if (document.visibilityState === "hidden") return;
      void load();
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
  }, [load]);

  function durationSecondsFromInputs() {
    return Math.min(60 * 60, Math.max(5, Math.floor(minutes) * 60 + Math.floor(seconds)));
  }

  function choiceProblem(rows: DraftChoice[]) {
    const problems: string[] = [];
    rows.forEach((row, index) => {
      const label = row.label.trim();
      const n = index + 1;
      if (!label) {
        problems.push(`Choice ${n} is blank. Enter a label or remove that row.`);
        return;
      }
      if (label.length > 80) {
        const shown = label.length > 36 ? `${label.slice(0, 36)}…` : label;
        problems.push(`Choice ${n} “${shown}” is longer than 80 characters.`);
      }
    });
    if (problems.length) return problems.join(" ");
    if (rows.length < 2) return "Add at least two choices.";
    if ((title.trim() || "New Live Poll").length > 120) {
      return "Poll title must be 120 characters or fewer.";
    }
    return null;
  }

  function showPanelError(message: string) {
    setPanelError(message);
    onError(message);
  }

  async function createPoll(e: FormEvent) {
    e.preventDefault();
    const problem = choiceProblem(choices);
    if (problem) {
      showPanelError(problem);
      return;
    }
    const labels = choices.map((c) => c.label.trim());
    setBusy(true);
    setPanelError(null);
    try {
      const res = await fetch("/api/organizer/live-voting", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim() || "New Live Poll",
          durationSeconds: durationSecondsFromInputs(),
          choices: labels,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showPanelError(data.error || "Could not create poll.");
        return;
      }
      composingNewPoll.current = false;
      editorDirty.current = false;
      setPanelError(null);
      onMessage("Live poll created.");
      await load();
      setSelectedId(data.poll.id);
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft() {
    if (!selected || selected.status !== "DRAFT") return;
    const problem = choiceProblem(choices);
    if (problem) {
      showPanelError(problem);
      return;
    }
    setBusy(true);
    setPanelError(null);
    try {
      const res = await fetch(`/api/organizer/live-voting/${selected.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          durationSeconds: durationSecondsFromInputs(),
          choices: choices
            .map((c, index) => ({
              id: c.id,
              label: c.label.trim(),
              sortOrder: index,
            }))
            .filter((c) => c.label),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showPanelError(data.error || "Could not save poll.");
        return;
      }
      editorDirty.current = false;
      onMessage("Poll saved.");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function startPoll() {
    if (!selected || selected.status !== "DRAFT") return;
    const problem = choiceProblem(choices);
    if (problem) {
      showPanelError(problem);
      return;
    }
    setBusy(true);
    setPanelError(null);
    try {
      const saveRes = await fetch(`/api/organizer/live-voting/${selected.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          durationSeconds: durationSecondsFromInputs(),
          choices: choices
            .map((c, index) => ({
              id: c.id,
              label: c.label.trim(),
              sortOrder: index,
            }))
            .filter((c) => c.label),
        }),
      });
      const saveData = await saveRes.json();
      if (!saveRes.ok) {
        showPanelError(saveData.error || "Could not save poll before start.");
        return;
      }

      const res = await fetch(`/api/organizer/live-voting/${selected.id}/start`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        showPanelError(data.error || "Could not start voting.");
        return;
      }
      onMessage("Voting started.");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function closePoll() {
    if (!selected) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/organizer/live-voting/${selected.id}/close`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        onError(data.error || "Could not close voting.");
        return;
      }
      onMessage("Voting closed.");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function duplicatePoll() {
    if (!selected) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/organizer/live-voting/${selected.id}/duplicate`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        onError(data.error || "Could not duplicate poll.");
        return;
      }
      onMessage("Poll duplicated as a new draft.");
      await load();
      setSelectedId(data.poll.id);
    } finally {
      setBusy(false);
    }
  }

  async function deletePoll() {
    if (!selected) return;
    if (selected.status === "OPEN") {
      onError("Close voting before deleting this poll. Active polls must be closed first.");
      setDeleteOpen(false);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/organizer/live-voting/${selected.id}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) {
        onError(data.error || "Could not delete poll.");
        return;
      }
      onMessage("Poll deleted.");
      setDeleteOpen(false);
      setSelectedId(null);
      await load();
    } finally {
      setBusy(false);
    }
  }

  function moveChoice(index: number, dir: -1 | 1) {
    editorDirty.current = true;
    setChoices((prev) => {
      const next = [...prev];
      const target = index + dir;
      if (target < 0 || target >= next.length) return prev;
      const tmp = next[index];
      next[index] = next[target];
      next[target] = tmp;
      return next;
    });
  }

  const isDraft = !selected || selected.status === "DRAFT";
  const isActive = selected?.status === "OPEN";
  const durationLabel = formatDuration(
    selected?.status === "DRAFT" ? durationSecondsFromInputs() : selected?.durationSeconds || 60,
  );

  return (
    <section id="guide-live-voting" className="panel scroll-mt-24 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="brand-mark text-2xl text-[var(--red)]">Live Voting</h2>
        <GuideHelpLink sectionId="org-live-voting" label="Live Voting help" />
      </div>
      <p className="mt-1 text-sm text-[var(--ink-soft)]">
        Create timed polls for talent rounds, guest awards, or other activities. Guests scan a QR
        to vote; the projector page shows live tallies. Timers use the server clock.
      </p>

      <div className="mt-4 grid gap-4 lg:grid-cols-[220px_1fr]">
        <div className="space-y-2">
          <button
            type="button"
            className="btn btn-secondary !min-h-10 w-full !px-3 !text-sm"
            disabled={busy}
            onClick={() => {
              composingNewPoll.current = true;
              editorDirty.current = false;
              setPanelError(null);
              setSelectedId(null);
              setTitle("");
              setMinutes(1);
              setSeconds(0);
              setChoices([
                { key: `n-${Date.now()}-1`, label: "" },
                { key: `n-${Date.now()}-2`, label: "" },
              ]);
            }}
          >
            New poll
          </button>
          <ul className="max-h-80 space-y-1 overflow-auto text-sm">
            {polls.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className={`w-full rounded-xl border px-3 py-2 text-left ${
                    selectedId === p.id
                      ? "border-[var(--gold)] bg-[var(--cream-deep)]"
                      : "border-[var(--red)]/10 bg-white"
                  }`}
                  onClick={() => {
                    composingNewPoll.current = false;
                    editorDirty.current = false;
                    setPanelError(null);
                    setSelectedId(p.id);
                  }}
                >
                  <span className="font-extrabold text-[var(--ink)]">{p.title}</span>
                  <span className="mt-0.5 block text-xs text-[var(--ink-soft)]">
                    {p.phase} · {formatDuration(p.durationSeconds)}
                  </span>
                </button>
              </li>
            ))}
            {polls.length === 0 && (
              <li className="text-[var(--ink-soft)]">No polls yet — create one.</li>
            )}
          </ul>
        </div>

        <div className="space-y-4">
          <form
            className="space-y-3"
            onSubmit={(e) => {
              if (selected) {
                e.preventDefault();
                void saveDraft();
              } else {
                void createPoll(e);
              }
            }}
          >
            <label className="block text-sm font-extrabold">
              Poll title
              <input
                className="mt-1 w-full rounded-xl border border-[var(--red)]/15 bg-white px-3 py-2"
                value={title}
                onChange={(e) => {
                  editorDirty.current = true;
                  setTitle(e.target.value);
                }}
                disabled={!isDraft}
                required
              />
            </label>

            <div className="flex flex-wrap items-end gap-3">
              <label className="text-sm font-extrabold">
                Minutes
                <input
                  type="number"
                  min={0}
                  max={60}
                  className="mt-1 w-20 rounded-xl border border-[var(--red)]/15 bg-white px-3 py-2"
                  value={minutes}
                  onChange={(e) => {
                    editorDirty.current = true;
                    setMinutes(Number(e.target.value) || 0);
                  }}
                  disabled={!isDraft}
                />
              </label>
              <label className="text-sm font-extrabold">
                Seconds
                <input
                  type="number"
                  min={0}
                  max={59}
                  className="mt-1 w-20 rounded-xl border border-[var(--red)]/15 bg-white px-3 py-2"
                  value={seconds}
                  onChange={(e) => {
                    editorDirty.current = true;
                    setSeconds(Number(e.target.value) || 0);
                  }}
                  disabled={!isDraft}
                />
              </label>
              <p className="pb-2 text-sm text-[var(--ink-soft)]">
                Duration: <strong>{durationLabel}</strong>
              </p>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-extrabold">
                  Choices <span className="font-semibold text-[var(--ink-soft)]">({choices.length})</span>
                </p>
                {isDraft && (
                  <button
                    type="button"
                    data-testid="add-choice"
                    className="btn btn-secondary !min-h-10 !px-3 !text-sm"
                    onClick={() => {
                      editorDirty.current = true;
                      setChoices((prev) => [
                        ...prev,
                        { key: `n-${Date.now()}-${prev.length}`, label: "" },
                      ]);
                    }}
                  >
                    + Add Choice
                  </button>
                )}
              </div>
              <ul
                data-testid="choice-editor-list"
                className="mt-2 max-h-[min(28rem,55vh)] space-y-2 overflow-y-auto overscroll-contain pr-1"
              >
                {choices.map((c, index) => (
                  <li key={c.key} className="flex flex-wrap items-center gap-2">
                    <span
                      className="w-8 shrink-0 text-right text-xs font-extrabold tabular-nums text-[var(--ink-soft)]"
                      aria-hidden
                    >
                      {index + 1}.
                    </span>
                    <input
                      className="min-w-0 flex-1 rounded-xl border border-[var(--red)]/15 bg-white px-3 py-2"
                      value={c.label}
                      placeholder={`Choice ${index + 1}`}
                      disabled={!isDraft}
                      onChange={(e) => {
                        editorDirty.current = true;
                        setChoices((prev) =>
                          prev.map((row) =>
                            row.key === c.key ? { ...row, label: e.target.value } : row,
                          ),
                        );
                      }}
                    />
                    {isDraft && (
                      <>
                        <button
                          type="button"
                          className="btn btn-secondary !min-h-9 !px-2 !text-xs"
                          onClick={() => moveChoice(index, -1)}
                          disabled={index === 0}
                        >
                          Up
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary !min-h-9 !px-2 !text-xs"
                          onClick={() => moveChoice(index, 1)}
                          disabled={index === choices.length - 1}
                        >
                          Down
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger !min-h-9 !px-2 !text-xs"
                          onClick={() => {
                            editorDirty.current = true;
                            setChoices((prev) => prev.filter((row) => row.key !== c.key));
                          }}
                          disabled={choices.length <= 2}
                        >
                          Remove
                        </button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
              {isDraft && (
                <p className="mt-2 text-xs text-[var(--ink-soft)]">
                  Add as many choices as you need. Numbering follows the current order.
                  Reorder, edit, or remove choices before voting starts.
                </p>
              )}
            </div>

            {panelError && (
              <p className="text-sm font-semibold text-[var(--red)]" role="alert">
                {panelError}
              </p>
            )}

            <div
              data-testid="poll-actions"
              className="sticky bottom-0 z-10 -mx-1 flex flex-wrap gap-2 border-t border-[var(--red)]/10 bg-[var(--cream)]/95 py-3 backdrop-blur-sm"
            >
              {!selected && (
                <button type="submit" className="btn btn-primary !min-h-10 !text-sm" disabled={busy}>
                  Create poll
                </button>
              )}
              {selected?.status === "DRAFT" && (
                <>
                  <button
                    type="button"
                    className="btn btn-secondary !min-h-10 !text-sm"
                    disabled={busy}
                    onClick={() => void saveDraft()}
                  >
                    Save draft
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary !min-h-10 !text-sm"
                    disabled={busy}
                    onClick={() => void startPoll()}
                  >
                    Start Voting ({durationLabel})
                  </button>
                  <button
                    type="button"
                    data-testid="delete-poll"
                    className="btn btn-danger !min-h-10 !text-sm"
                    disabled={busy}
                    onClick={() => setDeleteOpen(true)}
                  >
                    Delete Poll
                  </button>
                </>
              )}
              {selected?.phase === "open" && (
                <button
                  type="button"
                  className="btn btn-danger !min-h-10 !text-sm"
                  disabled={busy}
                  onClick={() => void closePoll()}
                >
                  Close Voting Now
                </button>
              )}
              {selected && selected.status !== "DRAFT" && (
                <>
                  <button
                    type="button"
                    className="btn btn-secondary !min-h-10 !text-sm"
                    disabled={busy}
                    onClick={() => void duplicatePoll()}
                  >
                    Duplicate for new round
                  </button>
                  <button
                    type="button"
                    data-testid="delete-poll"
                    className="btn btn-danger !min-h-10 !text-sm"
                    disabled={busy || isActive}
                    onClick={() => setDeleteOpen(true)}
                  >
                    Delete Poll
                  </button>
                </>
              )}
              {isActive && (
                <p className="w-full text-xs font-semibold text-[var(--red)]">
                  Close voting first. Active polls must be closed before they can be deleted.
                </p>
              )}
            </div>
          </form>

          {selected && (
            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-xl border border-[var(--red)]/10 p-3">
                <p className="text-sm font-extrabold text-[var(--green)]">Links & QR</p>
                {(() => {
                  const links = guestLinks(selected);
                  return (
                    <>
                <p className="mt-2 text-xs text-[var(--ink-soft)]">
                  Poll id: <code className="font-mono">{selected.publicId}</code>
                </p>
                <p className="mt-2 break-all text-xs text-[var(--ink-soft)]">
                  Vote: {links.voteUrl}
                </p>
                <p className="mt-1 break-all text-xs text-[var(--ink-soft)]">
                  Projector: {links.projectorUrl}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <a
                    className="btn btn-secondary !min-h-10 !px-3 !text-sm"
                    href={links.projectorPath}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open projector
                  </a>
                  <a
                    className="btn btn-secondary !min-h-10 !px-3 !text-sm"
                    href={links.votePath}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open guest page
                  </a>
                </div>
                    </>
                  );
                })()}
                {qr && (
                  <div className="mt-3 max-w-[180px]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={qr} alt="Voting QR code" className="w-full rounded-xl bg-white p-2" />
                    <SaveQrButton
                      qrDataUrl={qr}
                      fileName={`live-vote-${selected.publicId}.png`}
                      className="btn btn-secondary mt-2 w-full !min-h-10 !text-sm"
                      label="Save QR"
                    />
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-[var(--red)]/10 p-3">
                <p className="text-sm font-extrabold text-[var(--green)]">Live status</p>
                <p className="mt-1 text-sm text-[var(--ink-soft)]">
                  Phase: <strong>{selected.phase}</strong> · Votes: {selected.totalVotes}
                </p>
                {selected.phase === "open" && (
                  <p className="mt-2">
                    Remaining:{" "}
                    <LiveCountdown
                      serverNow={selected.serverNow}
                      closesAt={selected.closesAt}
                      remainingMs={selected.remainingMs}
                      clock={clock}
                      className="brand-mark text-2xl tabular-nums text-[var(--red)]"
                      onExpire={() => void load()}
                      onResync={() => void load()}
                    />
                  </p>
                )}
                <ul className="mt-3 max-h-56 space-y-1 overflow-y-auto overscroll-contain text-sm">
                  {selected.choices.map((c, index) => (
                    <li key={c.id}>
                      {index + 1}. {c.label}: <strong>{c.votes}</strong>
                    </li>
                  ))}
                </ul>
                {selected.result && (
                  <p className="mt-3 text-sm font-extrabold text-[var(--red)]">
                    {selected.result.kind === "no_votes" && "No votes cast"}
                    {selected.result.kind === "tie" &&
                      `Tie: ${selected.result.winners.map((w) => w.label).join(", ")}`}
                    {selected.result.kind === "winner" &&
                      `Winner: ${selected.result.winners[0]?.label} (${selected.result.winners[0]?.votes})`}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {deleteOpen && selected && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-4 sm:items-center"
          role="presentation"
          onClick={() => !busy && setDeleteOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-poll-title"
            data-testid="delete-poll-dialog"
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="delete-poll-title" className="brand-mark text-xl text-[var(--red)]">
              Delete Poll
            </h3>
            <p className="mt-3 text-sm text-[var(--ink)]">{DELETE_POLL_CONFIRM}</p>
            {isActive && (
              <p className="mt-2 text-sm font-semibold text-[var(--red)]">
                Close voting first. Active polls must be closed before they can be deleted.
              </p>
            )}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className="btn btn-secondary !min-h-10 !text-sm"
                disabled={busy}
                onClick={() => setDeleteOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger !min-h-10 !text-sm"
                disabled={busy || isActive}
                onClick={() => void deletePoll()}
              >
                Delete Poll
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { GuideHelpLink } from "@/components/guide/GuideHelpLink";
import { SaveQrButton } from "@/components/SaveQrButton";

type Stats = {
  totalRegistered: number;
  totalCheckedIn: number;
  eligibleParticipants: number;
  totalPrizes: number;
  remainingPrizes: number;
  confirmedWinners: number;
  claimed: number;
  unclaimed: number;
};

type Prize = {
  id: string;
  name: string;
  description: string | null;
  imageDataUrl: string | null;
  quantity: number;
  sortOrder: number;
  isActive: boolean;
  confirmed: number;
  remaining: number;
};

type Exclusion = {
  id: string;
  attendeeId: string;
  fullName: string;
  reason: string;
  createdAt: string;
};

type Winner = {
  id: string;
  prizeName: string;
  winnerDisplayName: string;
  ticketNumber: string;
  confirmedAt: string | null;
  claimedAt: string | null;
};

type ActiveDraw = {
  id: string;
  status: string;
  phase: string;
  prizeName: string;
  winnerDisplayName: string;
  winnerTicketNumber: string;
  eligibleCount: number;
  revealAt: string;
  serverNow: string;
};

type Dashboard = {
  settings: {
    eligibilityMode: "ALL_REGISTERED" | "CHECKED_IN_ONLY";
    excludePreviousWinners: boolean;
    animationDurationMs: number;
    countdownMs: number;
  };
  stats: Stats;
  prizes: Prize[];
  exclusions: Exclusion[];
  winners: Winner[];
  activeDraw: ActiveDraw | null;
  eligiblePreview: { id: string; fullName: string }[];
  eligibleTotal: number;
  livePath: string;
  liveUrl: string;
};

function idemKey(prefix: string) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

export function RaffleOrganizerPanel({
  onMessage,
  onError,
}: {
  onMessage: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [busy, setBusy] = useState(false);
  const [prizeName, setPrizeName] = useState("");
  const [prizeQty, setPrizeQty] = useState(1);
  const [prizeImage, setPrizeImage] = useState<string | null>(null);
  const [excludeQuery, setExcludeQuery] = useState("");
  const [excludeHits, setExcludeHits] = useState<
    { id: string; fullName: string; ticketNumber: string | null }[]
  >([]);
  const [excludeReason, setExcludeReason] = useState("");
  const [redrawReason, setRedrawReason] = useState("");
  const [resetText, setResetText] = useState("");
  const [qr, setQr] = useState<string | null>(null);
  const [selectedPrizeId, setSelectedPrizeId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/organizer/raffle", { cache: "no-store" });
    if (!res.ok) {
      if (res.status === 403) onError("Organizer only.");
      return;
    }
    const json = (await res.json()) as Dashboard;
    setData(json);
    setSelectedPrizeId((prev) => {
      if (prev && json.prizes.some((p) => p.id === prev && p.isActive)) return prev;
      return json.prizes.find((p) => p.isActive && p.remaining > 0)?.id ?? null;
    });
  }, [onError]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!data) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const active =
      data.activeDraw &&
      (data.activeDraw.status === "ANIMATING" || data.activeDraw.status === "REVEALED");
    const interval = active ? 1000 : 4000;
    function schedule() {
      timer = setTimeout(async () => {
        await load();
        if (!cancelled) schedule();
      }, interval);
    }
    schedule();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [data?.activeDraw?.status, load]);

  useEffect(() => {
    if (!data?.livePath) {
      setQr(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const origin =
        typeof window !== "undefined" ? window.location.origin.replace(/\/$/, "") : "";
      const url = origin ? `${origin}${data.livePath}` : data.liveUrl;
      const { qrDataUrl } = await import("@/lib/tickets");
      const dataUrl = await qrDataUrl(url);
      if (!cancelled) setQr(dataUrl);
    })();
    return () => {
      cancelled = true;
    };
  }, [data?.livePath, data?.liveUrl]);

  async function saveSettings(patch: Partial<Dashboard["settings"]>) {
    setBusy(true);
    try {
      const res = await fetch("/api/organizer/raffle/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      });
      const json = await res.json();
      if (!res.ok) {
        onError(json.error || "Could not save settings.");
        return;
      }
      onMessage("Raffle settings saved.");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function createPrize(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/organizer/raffle/prizes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: prizeName,
          quantity: prizeQty,
          imageDataUrl: prizeImage,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onError(json.error || "Could not create prize.");
        return;
      }
      setPrizeName("");
      setPrizeQty(1);
      setPrizeImage(null);
      onMessage(`Prize “${json.prize.name}” created.`);
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function deletePrize(id: string) {
    if (!confirm("Delete or deactivate this prize?")) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/organizer/raffle/prizes/${id}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok) {
        onError(json.error || "Could not delete prize.");
        return;
      }
      onMessage(json.deactivated ? "Prize deactivated (history kept)." : "Prize deleted.");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function searchExclude() {
    const res = await fetch(
      `/api/organizer/raffle/eligible?q=${encodeURIComponent(excludeQuery)}`,
      { cache: "no-store" },
    );
    if (!res.ok) return;
    const json = await res.json();
    setExcludeHits(json.attendees || []);
  }

  async function addExclusion(attendeeId: string) {
    if (excludeReason.trim().length < 3) {
      onError("Exclusion reason required (min 3 characters).");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/organizer/raffle/exclusions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ attendeeId, reason: excludeReason }),
      });
      const json = await res.json();
      if (!res.ok) {
        onError(json.error || "Could not exclude guest.");
        return;
      }
      onMessage(`Excluded ${json.exclusion.fullName}.`);
      setExcludeReason("");
      setExcludeHits([]);
      setExcludeQuery("");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function removeExclusion(id: string) {
    setBusy(true);
    try {
      const res = await fetch(`/api/organizer/raffle/exclusions/${id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const json = await res.json();
        onError(json.error || "Could not remove exclusion.");
        return;
      }
      onMessage("Exclusion removed.");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function startDraw() {
    if (!selectedPrizeId) {
      onError("Select a prize first.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/organizer/raffle/draw/start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prizeId: selectedPrizeId,
          idempotencyKey: idemKey("start"),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onError(json.error || "Could not start draw.");
        return;
      }
      onMessage(
        json.replay
          ? "Draw already started (idempotent replay)."
          : `Draw started — ${json.draw.eligibleCount} eligible.`,
      );
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function confirmWinner() {
    if (!data?.activeDraw) return;
    setBusy(true);
    try {
      const res = await fetch("/api/organizer/raffle/draw/confirm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ drawId: data.activeDraw.id }),
      });
      const json = await res.json();
      if (!res.ok) {
        onError(json.error || "Could not confirm.");
        return;
      }
      onMessage(`Winner confirmed: ${json.draw.winnerDisplayName}`);
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function redraw() {
    if (!data?.activeDraw && !data?.winners[0]) return;
    const drawId = data.activeDraw?.id;
    if (!drawId) {
      onError("No active draw to redraw. Void a confirmed winner from history if needed.");
      return;
    }
    if (redrawReason.trim().length < 3) {
      onError("Redraw reason is mandatory.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/organizer/raffle/draw/redraw", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          drawId,
          reason: redrawReason,
          idempotencyKey: idemKey("redraw"),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onError(json.error || "Could not redraw.");
        return;
      }
      setRedrawReason("");
      onMessage("Previous result voided — new draw started.");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function claim(drawId: string) {
    setBusy(true);
    try {
      const res = await fetch("/api/organizer/raffle/draw/claim", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ drawId }),
      });
      const json = await res.json();
      if (!res.ok) {
        onError(json.error || "Could not mark claimed.");
        return;
      }
      onMessage("Prize marked claimed.");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function resetRaffle(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/organizer/raffle/reset", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmation: resetText }),
      });
      const json = await res.json();
      if (!res.ok) {
        onError(json.error || "Reset failed.");
        return;
      }
      setResetText("");
      onMessage("Raffle reset — draws and exclusions cleared; prizes kept.");
      await load();
    } finally {
      setBusy(false);
    }
  }

  const liveUrl =
    typeof window !== "undefined" && data?.livePath
      ? `${window.location.origin}${data.livePath}`
      : data?.liveUrl || "/raffle/live";

  return (
    <section id="guide-live-raffle" className="panel scroll-mt-24 space-y-5 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="brand-mark text-2xl text-[var(--red)]">Live Grand Raffle</h2>
          <p className="mt-1 text-sm text-[var(--ink-soft)]">
            Organizer-only game-show draws. Guests watch at{" "}
            <code className="text-[var(--ink)]">/raffle/live</code> — no login.
          </p>
        </div>
        <GuideHelpLink sectionId="org-live-raffle" label="Live Raffle help" />
      </div>

      {data && (
        <>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4 lg:grid-cols-8">
            {[
              ["Registered", data.stats.totalRegistered],
              ["Checked in", data.stats.totalCheckedIn],
              ["Eligible", data.stats.eligibleParticipants],
              ["Prizes", data.stats.totalPrizes],
              ["Remaining", data.stats.remainingPrizes],
              ["Winners", data.stats.confirmedWinners],
              ["Claimed", data.stats.claimed],
              ["Unclaimed", data.stats.unclaimed],
            ].map(([label, value]) => (
              <div
                key={String(label)}
                className="rounded-xl border border-[var(--red)]/10 bg-[var(--cream-deep)]/60 px-3 py-2 text-center"
              >
                <p className="text-[10px] font-extrabold tracking-wide text-[var(--ink-soft)] uppercase">
                  {label}
                </p>
                <p className="brand-mark text-xl text-[var(--red)]">{value}</p>
              </div>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-3 rounded-xl border border-[var(--red)]/10 p-4">
              <h3 className="font-extrabold text-[var(--ink)]">Eligibility</h3>
              <label className="block text-sm">
                Who can win
                <select
                  className="mt-1 w-full rounded-lg border border-[var(--ink)]/15 bg-white px-3 py-2"
                  value={data.settings.eligibilityMode}
                  disabled={busy}
                  onChange={(e) =>
                    void saveSettings({
                      eligibilityMode: e.target.value as Dashboard["settings"]["eligibilityMode"],
                    })
                  }
                >
                  <option value="CHECKED_IN_ONLY">Checked-in only (default)</option>
                  <option value="ALL_REGISTERED">All registered guests</option>
                </select>
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={data.settings.excludePreviousWinners}
                  disabled={busy}
                  onChange={(e) =>
                    void saveSettings({ excludePreviousWinners: e.target.checked })
                  }
                />
                Exclude previous winners
              </label>
              <label className="block text-sm">
                Animation duration (ms, 8000–12000)
                <input
                  type="number"
                  min={8000}
                  max={12000}
                  step={500}
                  className="mt-1 w-full rounded-lg border border-[var(--ink)]/15 bg-white px-3 py-2"
                  defaultValue={data.settings.animationDurationMs}
                  disabled={busy}
                  onBlur={(e) =>
                    void saveSettings({
                      animationDurationMs: Number(e.target.value),
                    })
                  }
                />
              </label>
              <p className="text-xs text-[var(--ink-soft)]">
                Eligible now: <strong>{data.eligibleTotal}</strong>
                {data.eligiblePreview.length > 0 && (
                  <>
                    {" "}
                    — preview:{" "}
                    {data.eligiblePreview
                      .slice(0, 5)
                      .map((a) => a.fullName)
                      .join(", ")}
                    {data.eligibleTotal > 5 ? "…" : ""}
                  </>
                )}
              </p>
              <p className="text-xs text-[var(--ink-soft)]">
                Guest categories are not modeled in this app — eligibility is
                registered vs checked-in only.
              </p>
            </div>

            <div className="space-y-3 rounded-xl border border-[var(--red)]/10 p-4">
              <h3 className="font-extrabold text-[var(--ink)]">Public screen</h3>
              <p className="break-all text-sm text-[var(--ink-soft)]">{liveUrl}</p>
              <div className="flex flex-wrap gap-2">
                <a
                  className="btn btn-secondary text-sm"
                  href={data.livePath}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open presentation
                </a>
                <button
                  type="button"
                  className="btn btn-primary text-sm"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(liveUrl);
                      onMessage("Public link copied.");
                    } catch {
                      onError("Could not copy link.");
                    }
                  }}
                >
                  Copy link
                </button>
                {qr && (
                  <SaveQrButton qrDataUrl={qr} fileName="united-in-joy-live-raffle.png" />
                )}
              </div>
              {qr && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={qr} alt="Raffle QR" className="mt-2 h-36 w-36 rounded-lg bg-white p-2" />
              )}
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <form onSubmit={createPrize} className="space-y-3 rounded-xl border border-[var(--red)]/10 p-4">
              <h3 className="font-extrabold text-[var(--ink)]">Add prize</h3>
              <input
                className="w-full rounded-lg border border-[var(--ink)]/15 bg-white px-3 py-2"
                placeholder="Prize name"
                value={prizeName}
                onChange={(e) => setPrizeName(e.target.value)}
                required
              />
              <input
                type="number"
                min={1}
                max={100}
                className="w-full rounded-lg border border-[var(--ink)]/15 bg-white px-3 py-2"
                value={prizeQty}
                onChange={(e) => setPrizeQty(Number(e.target.value) || 1)}
              />
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) {
                    setPrizeImage(null);
                    return;
                  }
                  if (file.size > 400_000) {
                    onError("Image must be under ~400KB.");
                    e.target.value = "";
                    return;
                  }
                  try {
                    setPrizeImage(await fileToDataUrl(file));
                  } catch {
                    onError("Could not read image.");
                  }
                }}
              />
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Create prize
              </button>
            </form>

            <div className="space-y-2 rounded-xl border border-[var(--red)]/10 p-4">
              <h3 className="font-extrabold text-[var(--ink)]">Prizes</h3>
              <ul className="max-h-64 space-y-2 overflow-auto">
                {data.prizes.map((p) => (
                  <li
                    key={p.id}
                    className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 ${
                      selectedPrizeId === p.id ? "bg-[var(--gold-soft)]/40" : "bg-[var(--cream-deep)]/50"
                    } ${!p.isActive ? "opacity-50" : ""}`}
                  >
                    <button
                      type="button"
                      className="flex-1 text-left text-sm"
                      onClick={() => setSelectedPrizeId(p.id)}
                    >
                      <span className="font-extrabold">{p.name}</span>
                      <span className="text-[var(--ink-soft)]">
                        {" "}
                        · qty {p.quantity} · left {p.remaining}
                        {!p.isActive ? " · inactive" : ""}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="text-xs font-extrabold text-[var(--red)]"
                      onClick={() => void deletePrize(p.id)}
                    >
                      Delete
                    </button>
                  </li>
                ))}
                {data.prizes.length === 0 && (
                  <p className="text-sm text-[var(--ink-soft)]">No prizes yet.</p>
                )}
              </ul>
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-[var(--gold)]/40 bg-[var(--cream-deep)]/40 p-4">
            <h3 className="font-extrabold text-[var(--ink)]">Draw controls</h3>
            {data.activeDraw ? (
              <div className="space-y-2 text-sm">
                <p>
                  Active: <strong>{data.activeDraw.prizeName}</strong> · phase{" "}
                  <strong>{data.activeDraw.phase}</strong> · status{" "}
                  <strong>{data.activeDraw.status}</strong>
                </p>
                <p>
                  Desk preview winner:{" "}
                  <strong>{data.activeDraw.winnerDisplayName}</strong> (
                  {data.activeDraw.winnerTicketNumber})
                </p>
                <div className="flex flex-wrap gap-2">
                  {data.activeDraw.status !== "CONFIRMED" && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={
                        busy ||
                        data.activeDraw.phase === "countdown" ||
                        data.activeDraw.phase === "shuffle"
                      }
                      onClick={() => void confirmWinner()}
                    >
                      Confirm / announce winner
                    </button>
                  )}
                  {data.activeDraw.status === "CONFIRMED" && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy || !selectedPrizeId}
                      onClick={() => void startDraw()}
                    >
                      Next prize — start draw
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-end gap-2 pt-2">
                  <input
                    className="min-w-[220px] flex-1 rounded-lg border border-[var(--ink)]/15 bg-white px-3 py-2"
                    placeholder="Redraw reason (required)"
                    value={redrawReason}
                    onChange={(e) => setRedrawReason(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={busy}
                    onClick={() => void redraw()}
                  >
                    Redraw (void)
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || !selectedPrizeId}
                onClick={() => void startDraw()}
              >
                Start draw for selected prize
              </button>
            )}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-3 rounded-xl border border-[var(--red)]/10 p-4">
              <h3 className="font-extrabold text-[var(--ink)]">Exclude guests</h3>
              <div className="flex gap-2">
                <input
                  className="flex-1 rounded-lg border border-[var(--ink)]/15 bg-white px-3 py-2"
                  placeholder="Search name or ticket #"
                  value={excludeQuery}
                  onChange={(e) => setExcludeQuery(e.target.value)}
                />
                <button type="button" className="btn btn-secondary text-sm" onClick={() => void searchExclude()}>
                  Search
                </button>
              </div>
              <input
                className="w-full rounded-lg border border-[var(--ink)]/15 bg-white px-3 py-2"
                placeholder="Reason (required)"
                value={excludeReason}
                onChange={(e) => setExcludeReason(e.target.value)}
              />
              <ul className="max-h-40 space-y-1 overflow-auto text-sm">
                {excludeHits.map((h) => (
                  <li key={h.id} className="flex justify-between gap-2">
                    <span>
                      {h.fullName}{" "}
                      <span className="text-[var(--ink-soft)]">{h.ticketNumber}</span>
                    </span>
                    <button
                      type="button"
                      className="font-extrabold text-[var(--red)]"
                      onClick={() => void addExclusion(h.id)}
                    >
                      Exclude
                    </button>
                  </li>
                ))}
              </ul>
              <ul className="space-y-1 text-sm">
                {data.exclusions.map((ex) => (
                  <li key={ex.id} className="flex justify-between gap-2 rounded bg-[var(--cream-deep)]/60 px-2 py-1">
                    <span>
                      {ex.fullName} — {ex.reason}
                    </span>
                    <button
                      type="button"
                      className="text-xs font-extrabold"
                      onClick={() => void removeExclusion(ex.id)}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-3 rounded-xl border border-[var(--red)]/10 p-4">
              <h3 className="font-extrabold text-[var(--ink)]">Confirmed winners</h3>
              <ul className="max-h-64 space-y-2 overflow-auto text-sm">
                {data.winners.map((w) => (
                  <li
                    key={w.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--cream-deep)]/60 px-3 py-2"
                  >
                    <span>
                      <strong>{w.winnerDisplayName}</strong> — {w.prizeName}
                      <span className="text-[var(--ink-soft)]">
                        {" "}
                        · {w.ticketNumber}
                        {w.claimedAt ? " · claimed" : " · unclaimed"}
                      </span>
                    </span>
                    {!w.claimedAt && (
                      <button
                        type="button"
                        className="text-xs font-extrabold text-[var(--green)]"
                        onClick={() => void claim(w.id)}
                      >
                        Mark claimed
                      </button>
                    )}
                  </li>
                ))}
                {data.winners.length === 0 && (
                  <p className="text-[var(--ink-soft)]">No confirmed winners yet.</p>
                )}
              </ul>
            </div>
          </div>

          <form
            onSubmit={resetRaffle}
            className="space-y-2 rounded-xl border border-[var(--red)]/30 p-4"
          >
            <h3 className="font-extrabold text-[var(--red)]">Reset raffle</h3>
            <p className="text-xs text-[var(--ink-soft)]">
              Clears all draws, winners, and exclusions. Prizes are kept. Type{" "}
              <code>RESET RAFFLE</code> to confirm.
            </p>
            <input
              className="w-full rounded-lg border border-[var(--ink)]/15 bg-white px-3 py-2"
              value={resetText}
              onChange={(e) => setResetText(e.target.value)}
              placeholder="RESET RAFFLE"
            />
            <button type="submit" className="btn btn-danger" disabled={busy}>
              Reset raffle
            </button>
          </form>
        </>
      )}
    </section>
  );
}

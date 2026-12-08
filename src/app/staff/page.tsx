"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClientSiteHeader } from "@/components/ClientSiteHeader";
import { GuideHelpLink } from "@/components/guide/GuideHelpLink";
import { GuideNavButtons } from "@/components/guide/GuideNavButtons";
import { SiteFooter } from "@/components/SiteFooter";

type StaffInfo = {
  role: string;
  displayName: string;
  sessionId?: string;
  stationId?: string | null;
} | null;

type StaffAttendee = {
  id: string;
  fullName: string;
  status: string;
  ticketNumber?: string | null;
  ticketRef?: string | null;
  checkedInAt: string | null;
  checkInMethod?: string | null;
  managerName?: string;
  partyMembers?: {
    id: string;
    fullName: string;
    ticketNumber?: string | null;
    status: string;
    checkedInAt: string | null;
    checkInMethod?: string | null;
  }[];
};

type FeedbackKind = "success" | "duplicate" | "invalid" | null;

type LiveAttendance = {
  registered: number;
  checkedIn: number;
  remaining: number;
  capacity: number;
  attendancePercent: number;
  recent: {
    id: string;
    action: string;
    result: string | null;
    method: string | null;
    guestName: string | null;
    staffLabel: string | null;
    stationId: string | null;
    createdAt: string;
  }[];
};

function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `scan-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function playTone(kind: FeedbackKind, enabled: boolean) {
  if (!enabled || !kind || typeof window === "undefined") return;
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    const now = ctx.currentTime;
    if (kind === "success") {
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.12, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
      osc.start(now);
      osc.stop(now + 0.2);
    } else if (kind === "duplicate") {
      osc.frequency.value = 440;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.1, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
      osc.start(now);
      osc.stop(now + 0.38);
    } else {
      osc.frequency.value = 220;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.14, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
      osc.start(now);
      osc.stop(now + 0.48);
    }
    setTimeout(() => ctx.close().catch(() => undefined), 600);
  } catch {
    // audio optional
  }
}

export default function StaffPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [stationId, setStationId] = useState("");
  const [staff, setStaff] = useState<StaffInfo>(null);
  const [token, setToken] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<FeedbackKind>(null);
  const [guestPanel, setGuestPanel] = useState<{
    name: string;
    details: string;
    statusLine: string;
  } | null>(null);
  const [scanning, setScanning] = useState(false);
  const [audioOn, setAudioOn] = useState(true);
  const [busy, setBusy] = useState(false);
  const scannerRef = useRef<HTMLDivElement>(null);
  const html5Ref = useRef<{ stop: () => Promise<void>; pause?: () => void; resume?: () => void } | null>(null);
  const lastScanRef = useRef<{ value: string; at: number }>({ value: "", at: 0 });
  const [checkInQ, setCheckInQ] = useState("");
  const [checkInHits, setCheckInHits] = useState<StaffAttendee[]>([]);
  const [live, setLive] = useState<LiveAttendance | null>(null);
  const audioOnRef = useRef(audioOn);
  const stationRef = useRef(stationId);

  useEffect(() => {
    audioOnRef.current = audioOn;
  }, [audioOn]);
  useEffect(() => {
    stationRef.current = stationId;
  }, [stationId]);

  useEffect(() => {
    return () => {
      html5Ref.current?.stop().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    fetch("/api/auth/staff/me")
      .then(async (res) => {
        if (!res.ok) return;
        const data = await res.json();
        if (data.loggedIn) {
          setStaff({
            role: data.role,
            displayName: data.displayName,
            sessionId: data.sessionId,
            stationId: data.stationId,
          });
          if (data.stationId) setStationId(data.stationId);
        }
      })
      .catch(() => undefined);
  }, []);

  const refreshLive = useCallback(async () => {
    try {
      const res = await fetch("/api/attendance/live", { cache: "no-store" });
      if (!res.ok) return;
      setLive(await res.json());
    } catch {
      // ignore transient network errors
    }
  }, []);

  useEffect(() => {
    if (!staff) return;
    refreshLive();
    const id = window.setInterval(refreshLive, 2500);
    return () => window.clearInterval(id);
  }, [staff, refreshLive]);

  async function login(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/auth/staff/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username,
        password,
        stationId: stationId.trim() || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Login failed.");
      return;
    }
    setStaff({
      role: data.role,
      displayName: data.displayName,
      sessionId: data.sessionId,
      stationId: data.stationId,
    });
    if (data.stationId) setStationId(data.stationId);
    const next = new URLSearchParams(window.location.search).get("next");
    if (next && next.startsWith("/") && !next.startsWith("//")) {
      router.replace(next);
    }
  }

  async function logout() {
    await fetch("/api/auth/staff/logout", { method: "POST" });
    setStaff(null);
    setLive(null);
    setGuestPanel(null);
    setFeedback(null);
  }

  async function saveStation() {
    const value = stationId.trim();
    if (!value) return;
    const res = await fetch("/api/auth/staff/me", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stationId: value }),
    });
    if (res.ok) {
      setMessage(`Station set to “${value}”.`);
      setStaff((s) => (s ? { ...s, stationId: value } : s));
    }
  }

  const applyFeedback = useCallback(
    (kind: FeedbackKind, opts: { message?: string; error?: string; guest?: typeof guestPanel }) => {
      setFeedback(kind);
      setMessage(opts.message || null);
      setError(opts.error || null);
      if (opts.guest) setGuestPanel(opts.guest);
      playTone(kind, audioOnRef.current);
    },
    [],
  );

  async function checkIn(
    valueOrId: string,
    method: "qr" | "manual",
    byAttendeeId = false,
  ) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);

    let body: Record<string, string>;
    if (byAttendeeId) {
      body = { attendeeId: valueOrId, method };
    } else {
      const raw = valueOrId.trim();
      const { normalizeTicketNumber } = await import("@/lib/booking-ref");
      const { extractTicketToken } = await import("@/lib/tickets");
      const ticketNumber = normalizeTicketNumber(raw);
      body = ticketNumber
        ? { ticketNumber, method }
        : { token: extractTicketToken(raw) || raw, method };
    }

    const idempotencyKey = newIdempotencyKey();
    const station = stationRef.current.trim();

    try {
      const res = await fetch("/api/checkin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...body,
          idempotencyKey,
          stationId: station || undefined,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        const when = data.checkedInAt || data.attendee?.checkedInAt;
        const methodUsed = data.checkInMethod || data.attendee?.checkInMethod;
        const by = data.checkedInByName;
        const kind: FeedbackKind =
          data.feedback === "duplicate" || res.status === 409 ? "duplicate" : "invalid";
        const name = data.attendee?.fullName || "Guest";
        const details = data.attendee?.ticketNumber
          ? `Ticket ${data.attendee.ticketNumber}`
          : "No ticket number";
        const statusLine =
          kind === "duplicate"
            ? `Already checked in${methodUsed ? ` via ${methodUsed}` : ""}${
                when ? ` at ${new Date(when).toLocaleString()}` : ""
              }${by ? ` by ${by}` : ""}`
            : data.error || "Invalid / unrecognized ticket";
        applyFeedback(kind, {
          error: statusLine,
          guest: { name, details, statusLine },
        });
        return;
      }

      const tn = data.attendee.ticketNumber ? `Ticket ${data.attendee.ticketNumber}` : "";
      applyFeedback("success", {
        message: `Checked in: ${data.attendee.fullName}`,
        guest: {
          name: data.attendee.fullName,
          details: tn,
          statusLine: `Checked in · ${method}${
            data.attendee.checkedInAt
              ? ` · ${new Date(data.attendee.checkedInAt).toLocaleString()}`
              : ""
          }`,
        },
      });
      setToken("");
      refreshLive();
    } catch {
      applyFeedback("invalid", {
        error: "Network error — tap Retry. Duplicate check-ins stay blocked.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function searchForCheckIn() {
    setError(null);
    const res = await fetch(
      `/api/organizer/attendees?q=${encodeURIComponent(checkInQ.trim())}`,
    );
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Search failed.");
      return;
    }
    setCheckInHits((data.attendees || []).filter((a: StaffAttendee) => a.status === "ISSUED"));
  }

  async function toggleScan() {
    if (scanning) {
      await html5Ref.current?.stop().catch(() => undefined);
      html5Ref.current = null;
      setScanning(false);
      return;
    }
    setScanning(true);
    const { Html5Qrcode } = await import("html5-qrcode");
    const scanner = new Html5Qrcode("qr-reader");
    html5Ref.current = scanner;
    await scanner.start(
      { facingMode: "environment" },
      { fps: 10, qrbox: { width: 260, height: 260 } },
      async (decoded) => {
        const now = Date.now();
        // Continuous scan: ignore same code for 2.5s; never stop camera on success.
        if (
          lastScanRef.current.value === decoded &&
          now - lastScanRef.current.at < 2500
        ) {
          return;
        }
        if (busy) return;
        lastScanRef.current = { value: decoded, at: now };
        await checkIn(decoded, "qr");
      },
      () => undefined,
    );
  }

  const feedbackClass =
    feedback === "success"
      ? "border-emerald-500/50 bg-emerald-50 text-emerald-900"
      : feedback === "duplicate"
        ? "border-orange-400/60 bg-orange-50 text-orange-950"
        : feedback === "invalid"
          ? "border-red-500/50 bg-red-50 text-red-950"
          : "border-[var(--red)]/10 bg-white";

  return (
    <div className="page-shell staff-surface">
      <ClientSiteHeader />
      <div className="mx-auto max-w-lg px-4 py-8">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="brand-mark text-4xl text-[var(--red)]">Staff check-in</h1>
            <p className="mt-2 text-[var(--ink-soft)]">
              Multi-station QR check-in. Camera stays on after each scan. Never shows
              success until the server confirms.
            </p>
          </div>
          {staff ? <GuideNavButtons helpSectionId="staff-getting-started" /> : null}
        </div>

        {!staff ? (
          <form onSubmit={login} className="panel mt-8 space-y-4 p-5">
            <div>
              <label className="label" htmlFor="station">
                Station / device name
              </label>
              <input
                id="station"
                className="field"
                value={stationId}
                onChange={(e) => setStationId(e.target.value)}
                placeholder="e.g. Door A · iPad"
              />
            </div>
            <div>
              <label className="label" htmlFor="username">
                Username
              </label>
              <input
                id="username"
                className="field"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                required
              />
            </div>
            <div>
              <label className="label" htmlFor="password">
                Password
              </label>
              <input
                id="password"
                type="password"
                className="field"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
            </div>
            {error && <p className="text-[var(--red)]">{error}</p>}
            <button className="btn btn-primary w-full" type="submit">
              Sign in
            </button>
          </form>
        ) : (
          <div className="mt-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm">
                {staff.displayName} · {staff.role}
                {staff.stationId ? ` · ${staff.stationId}` : ""}
              </p>
              <button type="button" className="btn btn-secondary" onClick={logout}>
                Log out
              </button>
            </div>

            {staff.role === "ORGANIZER" && (
              <Link href="/organizer" className="btn btn-secondary w-full">
                Open organizer dashboard
              </Link>
            )}

            {live && (
              <div className="panel grid grid-cols-2 gap-3 p-4 text-sm sm:grid-cols-4">
                <div>
                  <p className="text-xs uppercase tracking-wide text-[var(--ink-soft)]">
                    Registered
                  </p>
                  <p className="text-xl font-extrabold">{live.registered}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-[var(--ink-soft)]">
                    Checked in
                  </p>
                  <p className="text-xl font-extrabold text-emerald-700">{live.checkedIn}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-[var(--ink-soft)]">
                    Remaining
                  </p>
                  <p className="text-xl font-extrabold">{live.remaining}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-[var(--ink-soft)]">
                    Attendance
                  </p>
                  <p className="text-xl font-extrabold">{live.attendancePercent}%</p>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="btn btn-primary flex-1" onClick={toggleScan}>
                {scanning ? "Stop camera" : "Start continuous QR scan"}
              </button>
              <GuideHelpLink sectionId="staff-check-in" label="QR scanning help" />
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={audioOn}
                  onChange={(e) => setAudioOn(e.target.checked)}
                />
                Audio
              </label>
            </div>
            <div id="qr-reader" ref={scannerRef} className="overflow-hidden rounded-2xl" />

            <div className={`rounded-2xl border-2 p-4 transition-colors ${feedbackClass}`}>
              {guestPanel ? (
                <>
                  <p className="text-xs uppercase tracking-wide opacity-70">Guest</p>
                  <p className="text-2xl font-extrabold leading-tight">{guestPanel.name}</p>
                  <p className="mt-1 text-sm opacity-80">{guestPanel.details}</p>
                  <p className="mt-2 text-sm font-semibold">{guestPanel.statusLine}</p>
                </>
              ) : (
                <p className="text-sm text-[var(--ink-soft)]">
                  Scan a ticket QR — green = checked in, orange = already in, red =
                  invalid.
                </p>
              )}
              {busy && <p className="mt-2 text-sm font-medium">Confirming with server…</p>}
              {error && feedback === "invalid" && (
                <button
                  type="button"
                  className="btn btn-secondary mt-3 w-full"
                  onClick={() => {
                    if (token.trim()) void checkIn(token, "manual");
                  }}
                >
                  Retry last manual entry
                </button>
              )}
            </div>

            <div className="flex gap-2">
              <input
                className="field"
                value={stationId}
                onChange={(e) => setStationId(e.target.value)}
                placeholder="Station name"
              />
              <button type="button" className="btn btn-secondary" onClick={saveStation}>
                Save
              </button>
            </div>

            <form
              className="panel space-y-4 p-5"
              onSubmit={(e) => {
                e.preventDefault();
                void checkIn(token, "manual");
              }}
            >
              <div>
                <label className="label" htmlFor="token">
                  Ticket number or ticket link (backup if QR won&apos;t scan)
                </label>
                <textarea
                  id="token"
                  className="field min-h-28 font-mono text-sm"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="UIJ2026-00425-01 or paste ticket link"
                  required
                />
              </div>
              <button className="btn btn-primary w-full" type="submit" disabled={busy}>
                Check In Manually
              </button>
            </form>

            <div className="panel space-y-3 p-5">
              <div className="flex items-center gap-2">
                <h2 className="font-extrabold text-[var(--red)]">Find guest · manual check-in</h2>
                <GuideHelpLink sectionId="staff-check-in" label="Manual check-in help" />
              </div>
              <p className="text-sm text-[var(--ink-soft)]">
                Search by name or ticket number. Group members check in one at a time.
              </p>
              <div className="flex gap-2">
                <input
                  className="field"
                  placeholder="Search name or ticket #"
                  value={checkInQ}
                  onChange={(e) => setCheckInQ(e.target.value)}
                />
                <button type="button" className="btn btn-secondary" onClick={searchForCheckIn}>
                  Search
                </button>
              </div>
              <ul className="space-y-2">
                {checkInHits.map((a) => (
                  <li
                    key={a.id}
                    className="rounded-xl border border-[var(--red)]/10 p-3 text-sm"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold">{a.fullName}</p>
                        <p className="text-xs text-[var(--ink-soft)]">
                          {a.ticketNumber || a.ticketRef || "—"}
                          {a.checkedInAt
                            ? ` · Already Checked In${a.checkInMethod ? ` (${a.checkInMethod})` : ""}`
                            : " · not checked in"}
                        </p>
                      </div>
                      {!a.checkedInAt ? (
                        <button
                          type="button"
                          className="btn btn-primary !min-h-10 !px-3 !text-sm"
                          disabled={busy}
                          onClick={() => void checkIn(a.id, "manual", true)}
                        >
                          Check In
                        </button>
                      ) : null}
                    </div>
                    {a.partyMembers && a.partyMembers.length > 1 && (
                      <ul className="mt-2 space-y-1 border-t border-[var(--red)]/10 pt-2 text-xs">
                        {a.partyMembers
                          .filter((m) => m.id !== a.id && m.status === "ISSUED")
                          .map((m) => (
                            <li key={m.id} className="flex items-center justify-between gap-2">
                              <span>
                                {m.fullName}
                                {m.checkedInAt
                                  ? ` · Already Checked In${m.checkInMethod ? ` (${m.checkInMethod})` : ""}`
                                  : " · not checked in"}
                              </span>
                              {!m.checkedInAt && (
                                <button
                                  type="button"
                                  className="btn btn-secondary !min-h-8 !px-2 !text-xs"
                                  disabled={busy}
                                  onClick={() => void checkIn(m.id, "manual", true)}
                                >
                                  Check In
                                </button>
                              )}
                            </li>
                          ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            </div>

            {staff.role === "ORGANIZER" && (
              <p className="text-sm text-[var(--ink-soft)]">
                Reverse check-ins and remove registrations from the{" "}
                <Link href="/organizer" className="underline">
                  organizer dashboard
                </Link>
                .
              </p>
            )}

            {live?.recent && live.recent.length > 0 && (
              <div className="panel space-y-2 p-4">
                <h2 className="font-extrabold text-[var(--red)]">Recent activity</h2>
                <ul className="max-h-48 space-y-1 overflow-y-auto text-xs">
                  {live.recent.slice(0, 12).map((r) => (
                    <li key={r.id} className="flex justify-between gap-2 border-b border-black/5 py-1">
                      <span>
                        {r.guestName || "—"} · {r.result || r.action}
                        {r.staffLabel ? ` · ${r.staffLabel}` : ""}
                      </span>
                      <span className="shrink-0 text-[var(--ink-soft)]">
                        {new Date(r.createdAt).toLocaleTimeString()}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {message && feedback === "success" && (
              <p className="text-emerald-700">{message}</p>
            )}
          </div>
        )}
      </div>
      <SiteFooter />
    </div>
  );
}

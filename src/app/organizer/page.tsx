"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ClientSiteHeader } from "@/components/ClientSiteHeader";
import { GuideHelpLink } from "@/components/guide/GuideHelpLink";
import { GuideNavButtons } from "@/components/guide/GuideNavButtons";
import { LiveVotingOrganizerPanel } from "@/components/LiveVotingOrganizerPanel";
import { RaffleOrganizerPanel } from "@/components/RaffleOrganizerPanel";
import { SiteFooter } from "@/components/SiteFooter";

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
    guestName: string | null;
    staffLabel: string | null;
    stationId: string | null;
    createdAt: string;
  }[];
};

type StaffAccountRow = {
  id: string;
  username: string;
  displayName: string;
  role: string;
  isActive: boolean;
  activeSessionCount: number;
};

type StaffSessionRow = {
  id: string;
  deviceLabel: string | null;
  userAgent: string | null;
  lastSeenAt: string;
  createdAt: string;
  account: {
    id: string;
    username: string;
    displayName: string;
    role: string;
    isActive: boolean;
  };
};

type Dashboard = {
  event: {
    name: string;
    dateLabel: string;
    venueLabel: string;
    capacity: number;
    registrationOpen: boolean;
    requireApproval: boolean;
    talentVotingState?: string;
    archiveMode?: boolean;
  };
  counts: {
    registered: number;
    issued: number;
    pending: number;
    revoked: number;
    removed?: number;
    checkedIn: number;
    groupsPending: number;
    groupsApproved: number;
    votes: number;
    voidedVotes?: number;
    capacity: number;
  };
  groups: {
    id: string;
    groupName: string;
    performanceTitle: string;
    talentType: string;
    status: string;
    performanceOrder: number | null;
    memberCount: number;
    leaderName: string;
    hasIneligibleMembers?: boolean;
    needsVerificationReview?: boolean;
    needsMemberReview?: boolean;
    memberReviewNote?: string | null;
    members?: {
      id: string;
      fullName: string;
      status: string;
      verifiedViaTicket?: boolean;
      ineligible?: boolean;
      needsVerification?: boolean;
    }[];
  }[];
};

type PartyMember = {
  id: string;
  fullName: string;
  ticketNumber?: string | null;
  status: string;
  checkedInAt: string | null;
  checkInMethod?: string | null;
};

type Attendee = {
  id: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  status: string;
  ticketNumber?: string | null;
  bookingRef?: string | null;
  ticketRef?: string | null;
  /** Individual Private Guest Code (ticketToken) — Find My Ticket for this guest. */
  privateGuestCode?: string | null;
  /** Group Private Guest Code (managerToken) — Find My Ticket / Manage for the booking. */
  groupPrivateGuestCode?: string | null;
  checkedInAt: string | null;
  checkInMethod?: string | null;
  removedAt?: string | null;
  removalReason?: string | null;
  partyId?: string;
  managerName?: string;
  partyEligible?: number;
  partyUsed?: number;
  partyRemaining?: number;
  partyAttendeeCount?: number;
  partyMembers?: PartyMember[];
  voteCastBy?: string | null;
  voteGroupName?: string | null;
  hasVoidedBallot?: boolean;
  voidedVoteGroupName?: string | null;
};

type VotingInfo = {
  /** False when Audience Choice is feature-flagged off for this deploy. */
  enabled?: boolean;
  featureEnabled?: boolean;
  visibility: "HIDDEN" | "REVEALED";
  talentVotingState: "CLOSED" | "OPEN";
  resultsPublished: boolean;
  resultsCorrectionPending?: boolean;
  resultsLabel: string;
  privateResults: { groupId: string; groupName: string; performanceTitle: string; votes: number }[];
  ties: null | { groupId: string; groupName: string; votes: number }[];
  voteCount: number;
  voidedVoteCount?: number;
  ballotAudit?: {
    id: string;
    attendeeName: string;
    groupName: string;
    castBy: string;
    managerName: string | null;
    createdAt: string;
    voidedAt?: string | null;
    voidedReason?: string | null;
  }[];
  publicPhase?: string;
  legacyKingQueenVoteCount?: number;
  note?: string;
};

function audienceChoiceUiEnabled(voting: VotingInfo | null): boolean {
  if (!voting) return false;
  if (voting.featureEnabled === false || voting.enabled === false) return false;
  return true;
}

export default function OrganizerPage() {
  const [authed, setAuthed] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [dash, setDash] = useState<Dashboard | null>(null);
  const [attendees, setAttendees] = useState<Attendee[]>([]);
  const [q, setQ] = useState("");
  const [showRemoved, setShowRemoved] = useState(false);
  const [voting, setVoting] = useState<VotingInfo | null>(null);
  const [logs, setLogs] = useState<
    { id: string; createdAt: string; actorLabel: string | null; action: string; detail: string | null }[]
  >([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const onLiveVotingMessage = useCallback((msg: string) => {
    setMessage(msg);
    setError(null);
  }, []);
  const onLiveVotingError = useCallback((msg: string) => {
    setError(msg);
    setMessage(null);
  }, []);
  const [copied, setCopied] = useState<string | null>(null);
  const [dupClusters, setDupClusters] = useState<
    {
      key: string;
      kind: string;
      members: {
        id: string;
        fullName: string;
        bookingRef: string;
        ticketNumber: string;
        status: string;
        checkedIn: boolean;
        hasVote: boolean;
      }[];
    }[]
  >([]);
  const [live, setLive] = useState<LiveAttendance | null>(null);
  const [staffAccounts, setStaffAccounts] = useState<StaffAccountRow[]>([]);
  const [staffSessions, setStaffSessions] = useState<StaffSessionRow[]>([]);
  const [newStaffUser, setNewStaffUser] = useState("");
  const [newStaffPass, setNewStaffPass] = useState("");
  const [newStaffName, setNewStaffName] = useState("");
  const [newStaffRole, setNewStaffRole] = useState<"STAFF" | "ORGANIZER">("STAFF");

  async function loadAll(includeRemoved = showRemoved) {
    const attendeesUrl = includeRemoved
      ? "/api/organizer/attendees?includeRemoved=1"
      : "/api/organizer/attendees";
    const [dRes, aRes, vRes, lRes] = await Promise.all([
      fetch("/api/organizer/dashboard"),
      fetch(attendeesUrl),
      fetch("/api/organizer/voting"),
      fetch("/api/organizer/audit"),
    ]);
    if (dRes.status === 403 || dRes.status === 401) {
      setAuthed(false);
      return;
    }
    setAuthed(true);
    setDash(await dRes.json());
    setAttendees((await aRes.json()).attendees || []);
    setVoting(await vRes.json());
    setLogs((await lRes.json()).logs || []);
    try {
      const dupRes = await fetch("/api/organizer/duplicates");
      if (dupRes.ok) {
        const dupJson = await dupRes.json();
        setDupClusters(dupJson.clusters || []);
      }
    } catch {
      // non-fatal
    }
  }

  const refreshLive = useCallback(async () => {
    try {
      const res = await fetch("/api/attendance/live", { cache: "no-store" });
      if (!res.ok) return;
      setLive(await res.json());
    } catch {
      // ignore
    }
  }, []);

  const loadStaffAdmin = useCallback(async () => {
    try {
      const [aRes, sRes] = await Promise.all([
        fetch("/api/organizer/staff"),
        fetch("/api/organizer/staff/sessions"),
      ]);
      if (aRes.ok) {
        const data = await aRes.json();
        setStaffAccounts(data.accounts || []);
      }
      if (sRes.ok) {
        const data = await sRes.json();
        setStaffSessions(data.sessions || []);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadAll().catch(() => setAuthed(false));
  }, []);

  useEffect(() => {
    if (!authed) return;
    refreshLive();
    loadStaffAdmin();
    const id = window.setInterval(() => {
      refreshLive();
      loadStaffAdmin();
      void fetch("/api/organizer/voting", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data) setVoting(data);
        })
        .catch(() => undefined);
      void fetch("/api/organizer/dashboard", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data) setDash(data);
        })
        .catch(() => undefined);
    }, 3000);
    return () => window.clearInterval(id);
  }, [authed, refreshLive, loadStaffAdmin]);

  async function login(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/auth/staff/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Login failed.");
      return;
    }
    if (data.role !== "ORGANIZER") {
      setError("Organizer account required.");
      return;
    }
    await loadAll();
  }

  async function search() {
    const params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    if (showRemoved) params.set("includeRemoved", "1");
    const res = await fetch(`/api/organizer/attendees?${params.toString()}`);
    const data = await res.json();
    setAttendees(data.attendees || []);
  }

  async function copyText(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setCopied(null);
    }
  }

  async function attendeeAction(
    attendeeId: string,
    action: "approve" | "revoke" | "resend" | "replace_qr",
  ) {
    setMessage(null);
    setError(null);
    let reason: string | undefined;
    if (action === "replace_qr") {
      const ok = confirm(
        "Replace QR code?\n\nThis INVALIDATES the previous QR. The same attendee, ticket number, check-in, and votes are kept — no duplicate person or extra vote is created.\n\nUse Re-send instead if the guest only lost their confirmation.",
      );
      if (!ok) return;
      const entered = prompt("Reason for replacing the QR (required):");
      if (!entered || entered.trim().length < 3) {
        setError("QR replace cancelled — reason required.");
        return;
      }
      reason = entered.trim();
    }
    const res = await fetch("/api/organizer/attendees/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeId, action, reason }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Action failed.");
      return;
    }
    if (action === "resend") {
      const code = data.privateGuestCode || data.ticketToken;
      setMessage(
        code
          ? `Re-sent existing ticket (same Private Guest Code / QR). Code: ${code}${
              data.link ? ` · Link: ${data.link}` : ""
            }`
          : data.message || "Existing ticket re-sent.",
      );
    } else if (data.votingCredential) {
      setMessage(
        `${data.message || "Done."} Voting code: ${data.votingCredential}${
          data.link ? ` · ${data.link}` : ""
        }`,
      );
    } else {
      setMessage(data.message || `Action ${action} complete.`);
    }
    await loadAll();
  }

  async function removeAttendee(a: Attendee) {
    setError(null);
    setMessage(null);
    const previewRes = await fetch(
      `/api/organizer/attendees/remove?attendeeId=${encodeURIComponent(a.id)}`,
    );
    const previewData = await previewRes.json();
    if (!previewRes.ok) {
      setError(previewData.error || "Could not load removal preview.");
      return;
    }
    const preview = previewData.preview as {
      fullName: string;
      ticketRef: string | null;
      hasActiveVote: boolean;
      voteGroupName: string | null;
      resultsPublished: boolean;
      talentGroups: { groupName: string }[];
    };
    const reason = prompt(
      [
        `Remove attendee “${preview.fullName}”?`,
        `Ticket ref: ${preview.ticketRef || "n/a"}`,
        preview.hasActiveVote
          ? `WARNING: already voted for ${preview.voteGroupName || "an act"} — ballot will be voided.`
          : "No active ballot.",
        preview.resultsPublished
          ? "Public results are published — they will be unpublished for organizer correction."
          : "",
        preview.talentGroups.length
          ? `Talent acts flagged for review: ${preview.talentGroups.map((g) => g.groupName).join(", ")}`
          : "",
        "",
        "Enter a reason (required):",
      ]
        .filter(Boolean)
        .join("\n"),
    );
    if (!reason || reason.trim().length < 3) {
      setError("Removal cancelled — reason required.");
      return;
    }
    let confirmVoidBallot = false;
    if (preview.hasActiveVote) {
      const ok = confirm(
        `Confirm voiding the ballot for ${preview.fullName}? The ballot is kept for audit and excluded from tallies.`,
      );
      if (!ok) {
        setError("Removal cancelled — organizer must confirm voiding the ballot.");
        return;
      }
      confirmVoidBallot = true;
    }
    const res = await fetch("/api/organizer/attendees/remove", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        attendeeId: a.id,
        reason: reason.trim(),
        confirmVoidBallot,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Removal failed.");
      return;
    }
    setMessage(
      `Removed ${data.fullName}. Party preserved.${
        data.resultsCorrectionPending && audienceChoiceUiEnabled(voting)
          ? " Republish Audience Choice after review."
          : ""
      }`,
    );
    await loadAll(true);
  }

  async function restoreAttendee(a: Attendee) {
    setError(null);
    setMessage(null);
    const reason =
      prompt(
        `Restore “${a.fullName}” (ticket was ${a.ticketRef || "n/a"})?\nOptional note:`,
      ) || undefined;
    const res = await fetch("/api/organizer/attendees/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeId: a.id, reason }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Restore failed.");
      return;
    }
    setMessage(
      `Restored ${data.fullName}. New ticket ref ${data.ticketRef}. Voting code: ${data.votingCredential}.${
        data.voidedBallotRetained ? " Voided ballot retained (no new vote)." : ""
      }${data.talentReviewPending ? " Talent act still flagged for review." : ""}`,
    );
    await loadAll(true);
  }

  async function manualCheckIn(a: Attendee | PartyMember) {
    setError(null);
    setMessage(null);
    if (a.status !== "ISSUED") {
      setError("Only issued tickets can be checked in.");
      return;
    }
    if (a.checkedInAt) {
      setError(
        `Already Checked In${a.checkInMethod ? ` (${a.checkInMethod})` : ""}${
          a.checkedInAt ? ` at ${new Date(a.checkedInAt).toLocaleString()}` : ""
        }.`,
      );
      return;
    }
    if (
      !confirm(
        `Check in “${a.fullName}” manually?\nTicket: ${"ticketNumber" in a ? a.ticketNumber || "n/a" : "n/a"}\n\nVerify identity before continuing.`,
      )
    ) {
      return;
    }
    const idempotencyKey =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `org-${Date.now()}-${a.id}`;
    const res = await fetch("/api/checkin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        attendeeId: a.id,
        method: "manual",
        idempotencyKey,
        stationId: "organizer-dashboard",
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      const when = data.checkedInAt || data.attendee?.checkedInAt;
      const method = data.checkInMethod || data.attendee?.checkInMethod;
      const by = data.checkedInByName ? ` by ${data.checkedInByName}` : "";
      setError(
        data.error === "Already Checked In" || res.status === 409
          ? `Already Checked In${method ? ` via ${method}` : ""}${
              when ? ` at ${new Date(when).toLocaleString()}` : ""
            }${by}.`
          : data.error || "Manual check-in failed.",
      );
      await loadAll();
      refreshLive();
      return;
    }
    setMessage(`Checked in: ${data.attendee.fullName} (manual).`);
    await loadAll();
    refreshLive();
  }

  async function undoCheckIn(a: Attendee | PartyMember) {
    setError(null);
    setMessage(null);
    const note =
      prompt(`Reverse check-in for “${a.fullName}”? Enter a reason:`) || "";
    if (note.trim().length < 3) {
      setError("Undo cancelled — reason required.");
      return;
    }
    const res = await fetch("/api/checkin/undo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeId: a.id, note: note.trim() }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Undo failed.");
      return;
    }
    setMessage(`Check-in reversed for ${data.attendee.fullName}.`);
    await loadAll();
    refreshLive();
  }

  async function createStaffAccount(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch("/api/organizer/staff", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: newStaffUser,
        password: newStaffPass,
        displayName: newStaffName || newStaffUser,
        role: newStaffRole,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Could not create staff account.");
      return;
    }
    setMessage(`Created staff account ${data.account.username}.`);
    setNewStaffUser("");
    setNewStaffPass("");
    setNewStaffName("");
    setNewStaffRole("STAFF");
    await loadStaffAdmin();
  }

  async function setStaffActive(id: string, isActive: boolean) {
    setError(null);
    const res = await fetch(`/api/organizer/staff/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Update failed.");
      return;
    }
    setMessage(
      isActive
        ? `Activated ${data.account.username}.`
        : `Deactivated ${data.account.username} (revoked ${data.revokedSessions || 0} sessions).`,
    );
    await loadStaffAdmin();
  }

  async function revokeSession(id: string) {
    setError(null);
    const res = await fetch(`/api/organizer/staff/sessions/${id}/revoke`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "organizer_dashboard" }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Revoke failed.");
      return;
    }
    setMessage("Session revoked.");
    await loadStaffAdmin();
  }

  async function permanentDeleteAttendee(a: Attendee) {
    setError(null);
    setMessage(null);
    const previewRes = await fetch(
      `/api/organizer/attendees/permanent-delete?attendeeId=${encodeURIComponent(a.id)}`,
    );
    const previewData = await previewRes.json();
    if (!previewRes.ok) {
      setError(previewData.error || "Could not load permanent-delete preview.");
      return;
    }
    const preview = previewData.preview as {
      fullName: string;
      ticketNumber: string | null;
      ticketRef: string | null;
      status: string;
      checkedInAt: string | null;
      checkInMethod: string | null;
      checkInEventCount: number;
      hasActiveVote: boolean;
      voteGroupName: string | null;
      voidedVoteCount: number;
      partyOtherMembers: { fullName: string; status: string }[];
      blockers: string[];
      requiresPurgeConfirm: boolean;
      requiresSoftRemoveFirst: boolean;
      isTalentLeader: boolean;
    };

    if (preview.blockers?.length) {
      setError(preview.blockers.join(" "));
      return;
    }

    const reason = prompt(
      [
        `PERMANENT DELETE — cannot be undone from this dashboard.`,
        `Name: ${preview.fullName}`,
        `Ticket #: ${preview.ticketNumber || "n/a"} · ref ${preview.ticketRef || "n/a"}`,
        `Status: ${preview.status}`,
        preview.checkedInAt
          ? `Checked in: yes (${preview.checkInMethod || "unknown"}) at ${preview.checkedInAt}`
          : "Checked in: no",
        preview.hasActiveVote
          ? `Voted: yes (${preview.voteGroupName || "ballot"}) — soft-remove first`
          : preview.voidedVoteCount
            ? `Voted: voided ballot(s) on file (${preview.voidedVoteCount}) — will be snapshotted then purged`
            : "Voted: no active ballot",
        preview.partyOtherMembers?.length
          ? `Group warning: ${preview.partyOtherMembers.length} other member(s) stay registered (${preview.partyOtherMembers
              .map((m) => m.fullName)
              .join(", ")})`
          : "Solo registration (or last active member).",
        "",
        "Enter a reason (required):",
      ].join("\n"),
    );
    if (!reason || reason.trim().length < 3) {
      setError("Permanent delete cancelled — reason required.");
      return;
    }

    const phrase = prompt(
      `Type DELETE (all caps) to permanently delete “${preview.fullName}”.`,
    );
    if (phrase !== "DELETE") {
      setError("Permanent delete cancelled — confirmation phrase must be DELETE.");
      return;
    }

    let confirmPurgeHistory = false;
    if (preview.requiresPurgeConfirm) {
      const ok = confirm(
        `This record has check-in / voided vote / competition history (${preview.checkInEventCount} check-in events, ${preview.voidedVoteCount} voided ballots). Continue? A non-sensitive snapshot is written to the audit log first. Other party members are NOT deleted.`,
      );
      if (!ok) {
        setError("Permanent delete cancelled.");
        return;
      }
      confirmPurgeHistory = true;
    }

    const res = await fetch("/api/organizer/attendees/permanent-delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        attendeeId: a.id,
        reason: reason.trim(),
        confirmPhrase: "DELETE",
        confirmPurgeHistory,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Permanent deletion failed.");
      return;
    }
    setMessage(
      `Permanently deleted ${data.fullName}. Preserved ${data.partyMembersPreserved} other party member(s).`,
    );
    await loadAll(true);
  }

  async function groupAction(
    groupId: string,
    action: "approve" | "reject" | "withdraw" | "set_order" | "clear_member_review",
    performanceOrder?: number,
  ) {
    setError(null);
    setMessage(null);
    const res = await fetch("/api/organizer/groups", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        groupId,
        action,
        performanceOrder,
        rejectionNote: action === "reject" ? "Rejected by organizer" : undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Group action failed.");
      return;
    }
    setMessage(`Group ${action} saved.`);
    await loadAll();
  }

  async function patchVoting(body: Record<string, unknown>, label: string) {
    setError(null);
    setMessage(null);
    let payload = { ...body };
    if (body.resultsPublished === true && voting?.ties && voting.ties.length > 1) {
      const resolveTieGroupId =
        prompt(
          `Audience Choice tie between: ${voting.ties.map((t) => t.groupName).join(", ")}. Enter group id:`,
        ) || undefined;
      if (!resolveTieGroupId) {
        setError("Publish cancelled — tie must be resolved.");
        return;
      }
      payload = { ...payload, resolveTieGroupId };
    }
    const res = await fetch("/api/organizer/voting", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      if (data.tied) {
        const winner = prompt(`Tied group ids: ${data.tied.join(", ")}. Paste winner group id:`);
        if (!winner) {
          setError(data.error);
          return;
        }
        const retry = await fetch("/api/organizer/voting", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, resolveTieGroupId: winner }),
        });
        const retryData = await retry.json();
        if (!retry.ok) {
          setError(retryData.error || "Update failed.");
          return;
        }
      } else {
        setError(data.error || "Update failed.");
        return;
      }
    }
    setMessage(label);
    await loadAll();
  }

  async function changeArchiveMode(nextArchived: boolean) {
    const phrase = nextArchived ? "ARCHIVE EVENT" : "REOPEN EVENT";
    const typed = prompt(
      nextArchived
        ? "This closes public access and makes historical records read-only. Type ARCHIVE EVENT to confirm."
        : "This reopens public participation and allows record changes. Type REOPEN EVENT to confirm.",
    );
    if (typed !== phrase) {
      setError(`Archive change cancelled. Type ${phrase} to confirm.`);
      return;
    }
    setError(null);
    setMessage(null);
    const res = await fetch("/api/organizer/archive", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archiveMode: nextArchived, confirmPhrase: typed }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Archive update failed.");
      return;
    }
    setMessage(
      data.archiveMode
        ? "Event archive is on. Public access is closed."
        : "Event reopened. Public participation is available again.",
    );
    await loadAll(true);
  }

  async function saveConfig(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const res = await fetch("/api/organizer/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        dateLabel: form.get("dateLabel"),
        venueLabel: form.get("venueLabel"),
        capacity: Number(form.get("capacity")),
        registrationOpen: form.get("registrationOpen") === "on",
        requireApproval: form.get("requireApproval") === "on",
      }),
    });
    if (!res.ok) {
      setError("Config update failed.");
      return;
    }
    setMessage("Event config saved.");
    await loadAll();
  }

  if (!authed) {
    return (
      <div className="page-shell staff-surface">
        <ClientSiteHeader compact />
        <div className="mx-auto max-w-lg px-4 py-8">
          <h1 className="brand-mark text-4xl text-[var(--red)]">Organizer</h1>
          <form onSubmit={login} className="panel mt-8 space-y-4 p-5">
            <div>
              <label className="label" htmlFor="username">
                Username
              </label>
              <input
                id="username"
                className="field"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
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
                required
              />
            </div>
            {error && <p className="text-[var(--red)]">{error}</p>}
            <button className="btn btn-primary w-full" type="submit">
              Sign in
            </button>
          </form>
        </div>
        <SiteFooter />
      </div>
    );
  }

  return (
    <div className="page-shell staff-surface">
      <ClientSiteHeader />
      <div className="mx-auto max-w-5xl space-y-8 px-4 py-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="brand-mark text-4xl text-[var(--red)]">Dashboard</h1>
            <p className="text-[var(--ink-soft)]">{dash?.event.name}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <GuideNavButtons helpSectionId="org-dashboard" />
            <Link href="/staff" className="btn btn-secondary">
              Check-in desk
            </Link>
          </div>
        </div>

        {error && <p className="text-[var(--red)]">{error}</p>}
        {message && <p className="text-[var(--green)]">{message}</p>}

        <section className="panel space-y-3 p-5">
          <h2 className="text-xl font-extrabold text-[var(--red)]">Event archive</h2>
          {dash?.event.archiveMode ? (
            <>
              <p className="text-[var(--ink-soft)]">
                The event is archived. Public pages, guest codes, voting, raffle participation,
                and staff check-in are closed. Historical records stay available here for review
                and export, and they are read-only.
              </p>
              <button
                className="btn btn-secondary"
                type="button"
                onClick={() => void changeArchiveMode(false)}
              >
                Reopen event
              </button>
            </>
          ) : (
            <>
              <p className="text-[var(--ink-soft)]">
                Archive mode is off. Turn it on to close public access and keep records read-only.
              </p>
              <button
                className="btn btn-primary"
                type="button"
                onClick={() => void changeArchiveMode(true)}
              >
                Archive event
              </button>
            </>
          )}
        </section>

        <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {(
            [
              ["Registered", live?.registered ?? dash?.counts.registered],
              ["Checked in", live?.checkedIn ?? dash?.counts.checkedIn],
              ["Remaining", live?.remaining],
              ["Attendance %", live ? `${live.attendancePercent}%` : null],
              ["Groups pending", dash?.counts.groupsPending],
              ...(audienceChoiceUiEnabled(voting)
                ? ([
                    ["Audience votes", dash?.counts.votes],
                    ["Voided ballots", dash?.counts.voidedVotes],
                  ] as const)
                : []),
              ["Removed", dash?.counts.removed],
            ] as const
          ).map(([label, value]) => (
            <div key={String(label)} className="panel p-4">
              <p className="text-sm text-[var(--red)]">{label}</p>
              <p className="brand-mark text-3xl">{value ?? "—"}</p>
            </div>
          ))}
        </section>

        {live?.recent && live.recent.length > 0 && (
          <section className="panel p-5">
            <h2 className="brand-mark text-2xl text-[var(--red)]">Live check-in activity</h2>
            <p className="mt-1 text-sm text-[var(--ink-soft)]">
              Auto-refreshes every few seconds across all staff stations.
            </p>
            <ul className="mt-3 max-h-48 space-y-1 overflow-auto text-sm">
              {live.recent.slice(0, 20).map((r) => (
                <li key={r.id} className="flex justify-between gap-2 border-b border-[var(--red)]/5 py-1">
                  <span>
                    {r.guestName || "—"} · {r.result || r.action}
                    {r.staffLabel ? ` · ${r.staffLabel}` : ""}
                    {r.stationId ? ` · ${r.stationId}` : ""}
                  </span>
                  <span className="shrink-0 text-[var(--ink-soft)]">
                    {new Date(r.createdAt).toLocaleTimeString()}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="panel space-y-4 p-5">
          <h2 className="brand-mark text-2xl text-[var(--red)]">Staff accounts &amp; sessions</h2>
          <p className="text-sm text-[var(--ink-soft)]">
            Each phone/tablet keeps an independent session. New logins never log out other
            devices. Deactivate an account or revoke a session to cut access immediately.
          </p>
          <form onSubmit={createStaffAccount} className="grid gap-2 md:grid-cols-5">
            <input
              className="field"
              placeholder="Username"
              value={newStaffUser}
              onChange={(e) => setNewStaffUser(e.target.value)}
              required
            />
            <input
              className="field"
              type="password"
              placeholder="Password (8+)"
              value={newStaffPass}
              onChange={(e) => setNewStaffPass(e.target.value)}
              required
            />
            <input
              className="field"
              placeholder="Display name"
              value={newStaffName}
              onChange={(e) => setNewStaffName(e.target.value)}
            />
            <select
              className="field"
              value={newStaffRole}
              onChange={(e) => setNewStaffRole(e.target.value as "STAFF" | "ORGANIZER")}
            >
              <option value="STAFF">STAFF</option>
              <option value="ORGANIZER">ORGANIZER</option>
            </select>
            <button className="btn btn-primary" type="submit">
              Create account
            </button>
          </form>
          <ul className="space-y-2 text-sm">
            {staffAccounts.map((a) => (
              <li
                key={a.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--red)]/10 p-3"
              >
                <div>
                  <p className="font-semibold">
                    {a.displayName}{" "}
                    <span className="font-normal text-[var(--ink-soft)]">
                      @{a.username} · {a.role}
                      {!a.isActive ? " · inactive" : ""}
                      {` · ${a.activeSessionCount} active session(s)`}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  className={a.isActive ? "btn btn-danger !min-h-10 !px-3 !text-sm" : "btn btn-secondary !min-h-10 !px-3 !text-sm"}
                  onClick={() => void setStaffActive(a.id, !a.isActive)}
                >
                  {a.isActive ? "Deactivate" : "Activate"}
                </button>
              </li>
            ))}
          </ul>
          <div>
            <h3 className="font-extrabold text-[var(--green)]">Active sessions</h3>
            <ul className="mt-2 max-h-56 space-y-2 overflow-auto text-sm">
              {staffSessions.length === 0 && (
                <li className="text-[var(--ink-soft)]">No active sessions.</li>
              )}
              {staffSessions.map((s) => (
                <li
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--red)]/10 p-3"
                >
                  <div>
                    <p className="font-semibold">
                      {s.account.displayName} (@{s.account.username})
                    </p>
                    <p className="text-xs text-[var(--ink-soft)]">
                      {s.deviceLabel || "Unnamed station"} · last seen{" "}
                      {new Date(s.lastSeenAt).toLocaleString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-danger !min-h-10 !px-3 !text-sm"
                    onClick={() => void revokeSession(s.id)}
                  >
                    Revoke
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="panel p-5">
          <h2 className="brand-mark text-2xl text-[var(--red)]">Event config</h2>
          <form onSubmit={saveConfig} className="mt-4 grid gap-3 md:grid-cols-2">
            <div>
              <label className="label">Date label</label>
              <input className="field" name="dateLabel" defaultValue={dash?.event.dateLabel} />
            </div>
            <div>
              <label className="label">Venue label</label>
              <input className="field" name="venueLabel" defaultValue={dash?.event.venueLabel} />
            </div>
            <div>
              <label className="label">Capacity</label>
              <input
                className="field"
                name="capacity"
                type="number"
                defaultValue={dash?.event.capacity}
              />
            </div>
            <div className="flex flex-col justify-end gap-2 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  name="registrationOpen"
                  defaultChecked={dash?.event.registrationOpen}
                />
                Registration open
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  name="requireApproval"
                  defaultChecked={dash?.event.requireApproval}
                />
                Require approval before ticket issue
              </label>
            </div>
            <button className="btn btn-primary md:col-span-2" type="submit">
              Save config
            </button>
          </form>
        </section>

        <section id="guide-attendees" className="panel scroll-mt-24 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <h2 className="brand-mark text-2xl text-[var(--red)]">Attendees</h2>
              <GuideHelpLink sectionId="org-guests" label="Registration management help" />
            </div>
            <div className="flex gap-2">
              <a className="btn btn-secondary" href="/api/organizer/export?type=attendees">
                CSV
              </a>
              <a className="btn btn-secondary" href="/api/organizer/export?type=groups">
                Groups CSV
              </a>
              <a className="btn btn-secondary" href="/api/organizer/export?type=audit">
                Audit CSV
              </a>
              <a className="btn btn-secondary" href="/api/organizer/export?type=checkin-audit">
                Check-in audit CSV
              </a>
              {audienceChoiceUiEnabled(voting) && (
                <a className="btn btn-secondary" href="/api/organizer/export?type=votes">
                  Votes CSV
                </a>
              )}
            </div>
          </div>
          <p className="mt-2 text-sm text-[var(--ink-soft)]">
            Lost-code recovery: search the guest, then copy their{" "}
            <span className="font-semibold text-[var(--ink)]">Private Guest Code</span>{" "}
            (individual ticket) or the{" "}
            <span className="font-semibold text-[var(--ink)]">Group Private Guest Code</span>{" "}
            for Find My Ticket / Manage. Codes are existing credentials — not regenerated.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <input
              className="field"
              placeholder="Search name, booking ref, ticket #, phone, email"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void search();
              }}
            />
            <button type="button" className="btn btn-secondary" onClick={search}>
              Search
            </button>
            <label className="flex items-center gap-2 text-sm text-[var(--ink-soft)]">
              <input
                type="checkbox"
                checked={showRemoved}
                onChange={async (e) => {
                  const next = e.target.checked;
                  setShowRemoved(next);
                  await loadAll(next);
                }}
              />
              Show removed
            </label>
          </div>
          <div className="mt-4 max-h-96 space-y-2 overflow-auto">
            {attendees.map((a) => (
              <div
                key={a.id}
                className="rounded-xl border border-[var(--red)]/10 p-3"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="font-semibold">{a.fullName}</p>
                  <p className="text-sm text-[var(--ink-soft)]">
                    {a.status}
                    {a.ticketRef ? ` · ref ${a.ticketRef}` : ""}
                    {a.checkedInAt
                      ? ` · checked in${a.checkInMethod ? ` (${a.checkInMethod})` : ""}`
                      : ""}
                    {a.email ? ` · ${a.email}` : ""}
                    {a.ticketNumber ? ` · ${a.ticketNumber}` : ""}
                    {a.bookingRef ? ` · ${a.bookingRef}` : ""}
                  </p>
                  <p className="text-xs text-[var(--ink-soft)]">
                    Manager {a.managerName || "—"}
                    {a.partyAttendeeCount != null
                      ? ` · party of ${a.partyAttendeeCount}`
                      : ""}
                    {typeof a.partyEligible === "number"
                      ? ` · votes ${a.partyUsed ?? 0}/${a.partyEligible} used (${a.partyRemaining ?? 0} left)`
                      : ""}
                    {a.voteGroupName
                      ? ` · ballot: ${a.voteGroupName} (${a.voteCastBy === "MANAGER" ? "manager" : "self"})`
                      : ""}
                    {a.hasVoidedBallot
                      ? ` · voided ballot${a.voidedVoteGroupName ? `: ${a.voidedVoteGroupName}` : ""}`
                      : ""}
                    {a.status === "REMOVED" && a.removalReason
                      ? ` · reason: ${a.removalReason}`
                      : ""}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  {a.status === "PENDING" && (
                    <button
                      type="button"
                      className="btn btn-primary !min-h-10 !px-3 !text-sm"
                      onClick={() => attendeeAction(a.id, "approve")}
                    >
                      Approve
                    </button>
                  )}
                  {a.status === "ISSUED" && !a.checkedInAt && (
                    <button
                      type="button"
                      className="btn btn-primary !min-h-10 !px-3 !text-sm"
                      onClick={() => manualCheckIn(a)}
                    >
                      Check In Manually
                    </button>
                  )}
                  {a.status === "ISSUED" && a.checkedInAt && (
                    <button
                      type="button"
                      className="btn btn-secondary !min-h-10 !px-3 !text-sm"
                      onClick={() => void undoCheckIn(a)}
                    >
                      Reverse check-in
                    </button>
                  )}
                  {a.status === "REMOVED" ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-primary !min-h-10 !px-3 !text-sm"
                        onClick={() => restoreAttendee(a)}
                      >
                        Restore
                      </button>
                      <details className="rounded-xl border border-[var(--red)]/20 px-2 py-1 text-sm">
                        <summary className="cursor-pointer font-semibold text-[var(--red)]">
                          Admin actions
                        </summary>
                        <button
                          type="button"
                          className="btn btn-danger mt-2 !min-h-10 !px-3 !text-sm"
                          onClick={() => permanentDeleteAttendee(a)}
                        >
                          Permanently Delete
                        </button>
                      </details>
                    </>
                  ) : (
                    <>
                      {a.status !== "REVOKED" && (
                        <button
                          type="button"
                          className="btn btn-secondary !min-h-10 !px-3 !text-sm"
                          onClick={() => removeAttendee(a)}
                        >
                          Remove attendee
                        </button>
                      )}
                      {a.status !== "REVOKED" && (
                        <button
                          type="button"
                          className="btn btn-secondary !min-h-10 !px-3 !text-sm"
                          onClick={() => attendeeAction(a.id, "revoke")}
                        >
                          Revoke
                        </button>
                      )}
                      {a.status === "ISSUED" && (
                        <button
                          type="button"
                          className="btn btn-secondary !min-h-10 !px-3 !text-sm"
                          onClick={() => attendeeAction(a.id, "resend")}
                        >
                          Re-send ticket
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-secondary !min-h-10 !px-3 !text-sm"
                        onClick={() => attendeeAction(a.id, "replace_qr")}
                      >
                        Replace QR
                      </button>
                      <details className="rounded-xl border border-[var(--red)]/20 px-2 py-1 text-sm">
                        <summary className="cursor-pointer font-semibold text-[var(--red)]">
                          Admin actions
                        </summary>
                        <button
                          type="button"
                          className="btn btn-danger mt-2 !min-h-10 !px-3 !text-sm"
                          onClick={() => permanentDeleteAttendee(a)}
                        >
                          Permanently Delete
                        </button>
                      </details>
                    </>
                  )}
                </div>
                </div>
                {(a.privateGuestCode || a.groupPrivateGuestCode) && (
                  <div className="mt-3 w-full space-y-2 rounded-lg border border-[var(--red)]/15 bg-white/70 p-2.5 text-xs">
                    {a.privateGuestCode && (
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--ink)]">
                            Private Guest Code
                            <span className="ml-1 font-normal text-[var(--ink-soft)]">
                              (this guest → Find My Ticket)
                            </span>
                          </span>
                          <button
                            type="button"
                            className="btn btn-secondary !min-h-7 shrink-0 !px-2 !text-xs"
                            onClick={() =>
                              copyText(`ind-${a.id}`, a.privateGuestCode!)
                            }
                          >
                            {copied === `ind-${a.id}` ? "Copied!" : "Copy"}
                          </button>
                        </div>
                        <code className="block w-full overflow-x-auto whitespace-nowrap rounded border border-[var(--red)]/10 bg-[var(--cream)] px-2 py-1.5 font-mono text-[12px] leading-snug text-[var(--ink)]">
                          {a.privateGuestCode}
                        </code>
                      </div>
                    )}
                    {a.groupPrivateGuestCode && (
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--ink)]">
                            Group Private Guest Code
                            <span className="ml-1 font-normal text-[var(--ink-soft)]">
                              (booking → Find My Ticket / Manage)
                            </span>
                          </span>
                          <button
                            type="button"
                            className="btn btn-secondary !min-h-7 shrink-0 !px-2 !text-xs"
                            onClick={() =>
                              copyText(`grp-${a.id}`, a.groupPrivateGuestCode!)
                            }
                          >
                            {copied === `grp-${a.id}` ? "Copied!" : "Copy"}
                          </button>
                        </div>
                        <code className="block w-full overflow-x-auto whitespace-nowrap rounded border border-[var(--red)]/10 bg-[var(--cream)] px-2 py-1.5 font-mono text-[12px] leading-snug text-[var(--ink)]">
                          {a.groupPrivateGuestCode}
                        </code>
                      </div>
                    )}
                  </div>
                )}
                {a.partyMembers && a.partyMembers.length > 1 && (
                  <ul className="mt-2 space-y-1 border-t border-[var(--red)]/10 pt-2 text-xs text-[var(--ink-soft)]">
                    {a.partyMembers.map((m) => (
                      <li key={m.id} className="flex flex-wrap items-center gap-2">
                        <span>
                          {m.fullName}
                          {m.ticketNumber ? ` · ${m.ticketNumber}` : ""}
                          {m.checkedInAt
                            ? ` · checked in${m.checkInMethod ? ` (${m.checkInMethod})` : ""}`
                            : " · not checked in"}
                        </span>
                        {m.id !== a.id &&
                          m.status === "ISSUED" &&
                          !m.checkedInAt && (
                            <button
                              type="button"
                              className="btn btn-secondary !min-h-8 !px-2 !text-xs"
                              onClick={() => manualCheckIn(m)}
                            >
                              Check In Manually
                            </button>
                          )}
                        {m.status === "ISSUED" && m.checkedInAt && (
                          <button
                            type="button"
                            className="btn btn-secondary !min-h-8 !px-2 !text-xs"
                            onClick={() => void undoCheckIn(m)}
                          >
                            Reverse
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </section>

        <section className="panel p-5">
          <h2 className="brand-mark text-2xl text-[var(--red)]">Possible duplicates</h2>
          <p className="mt-1 text-sm text-[var(--ink-soft)]">
            Review only — nothing is merged or deleted automatically. Preserve check-in and
            votes when resolving.
          </p>
          {dupClusters.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--ink-soft)]">No email/phone clusters found.</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {dupClusters.slice(0, 20).map((c) => (
                <li key={c.key} className="rounded-xl border border-[var(--red)]/10 p-3 text-sm">
                  <p className="font-semibold text-[var(--red)]">
                    {c.kind === "email" ? "Shared email" : "Shared phone"} · {c.members.length}{" "}
                    records
                  </p>
                  <ul className="mt-2 space-y-1">
                    {c.members.map((m) => (
                      <li key={m.id}>
                        {m.fullName} · {m.bookingRef} · {m.ticketNumber} · {m.status}
                        {m.checkedIn ? " · checked in" : ""}
                        {m.hasVote ? " · voted" : ""}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel p-5">
          <h2 className="brand-mark text-2xl text-[var(--red)]">
            Christmas Group Talent Show
          </h2>
          <p className="mt-1 text-sm text-[var(--ink-soft)]">
            Approve groups and set performance order. Approved groups are the performing
            acts
            {audienceChoiceUiEnabled(voting)
              ? " (and later, when you reveal Audience Choice, the ballot)."
              : "."}
          </p>
          <div className="mt-4 space-y-3">
            {(dash?.groups || []).map((g) => (
              <div
                key={g.id}
                className="rounded-xl border border-[var(--red)]/10 p-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-extrabold text-[var(--ink)]">
                      {g.groupName}{" "}
                      <span className="text-sm font-normal text-[var(--ink-soft)]">
                        · {g.status}
                        {g.performanceOrder != null ? ` · #${g.performanceOrder}` : ""}
                      </span>
                    </p>
                    <p className="text-sm">{g.performanceTitle}</p>
                    <p className="text-xs text-[var(--ink-soft)]">
                      {g.talentType} · leader {g.leaderName} · {g.memberCount} members
                    </p>
                    {(g.hasIneligibleMembers ||
                      g.needsVerificationReview ||
                      g.needsMemberReview) && (
                      <p className="mt-1 text-xs font-semibold text-[var(--red)]">
                        {g.hasIneligibleMembers ? "Flagged: member cancelled/ineligible. " : ""}
                        {g.needsVerificationReview
                          ? "Legacy entry — ticket verification review recommended. "
                          : ""}
                        {g.needsMemberReview
                          ? g.memberReviewNote ||
                            "Member soft-removed — review this act before showtime."
                          : ""}
                      </p>
                    )}
                    {g.members && g.members.length > 0 && (
                      <ul className="mt-2 space-y-0.5 text-xs text-[var(--ink-soft)]">
                        {g.members.map((m) => (
                          <li key={m.id}>
                            {m.fullName} · {m.status}
                            {m.verifiedViaTicket === false ? " · needs verification" : " · ticket-linked"}
                            {m.ineligible ? " · ineligible" : ""}
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="mt-1 font-mono text-[0.65rem] text-[var(--ink-soft)]">
                      {g.id}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {g.status !== "APPROVED" && (
                      <button
                        type="button"
                        className="btn btn-primary !min-h-10 !px-3 !text-sm"
                        onClick={() => groupAction(g.id, "approve")}
                      >
                        Approve
                      </button>
                    )}
                    {g.status === "PENDING" && (
                      <button
                        type="button"
                        className="btn btn-danger !min-h-10 !px-3 !text-sm"
                        onClick={() => groupAction(g.id, "reject")}
                      >
                        Reject
                      </button>
                    )}
                    {g.status === "APPROVED" && (
                      <button
                        type="button"
                        className="btn btn-secondary !min-h-10 !px-3 !text-sm"
                        onClick={() => {
                          const order = Number(
                            prompt("Performance order number?", String(g.performanceOrder || 1)),
                          );
                          if (!Number.isFinite(order) || order < 1) return;
                          groupAction(g.id, "set_order", order);
                        }}
                      >
                        Set order
                      </button>
                    )}
                    {g.needsMemberReview && (
                      <button
                        type="button"
                        className="btn btn-secondary !min-h-10 !px-3 !text-sm"
                        onClick={() => groupAction(g.id, "clear_member_review")}
                      >
                        Clear member review
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
            {(dash?.groups || []).length === 0 && (
              <p className="text-[var(--ink-soft)]">No groups registered yet.</p>
            )}
          </div>
        </section>

        <LiveVotingOrganizerPanel
          onMessage={onLiveVotingMessage}
          onError={onLiveVotingError}
        />

        <RaffleOrganizerPanel
          onMessage={(msg) => {
            setMessage(msg);
            setError(null);
          }}
          onError={(msg) => {
            setError(msg);
            setMessage(null);
          }}
        />

        {audienceChoiceUiEnabled(voting) && (
          <section className="panel p-5">
            <h2 className="brand-mark text-2xl text-[var(--red)]">Audience Choice (private)</h2>
            <p className="mt-1 text-sm text-[var(--ink-soft)]">
              Voting stays off public pages until you reveal it. Phase:{" "}
              <strong>{voting?.publicPhase || "hidden"}</strong>. Votes cast:{" "}
              {voting?.voteCount ?? 0}
              {typeof voting?.voidedVoteCount === "number"
                ? ` · voided ${voting.voidedVoteCount}`
                : ""}
              .
              {voting?.note ? ` ${voting.note}` : ""}
            </p>
            {voting?.resultsCorrectionPending && (
              <p className="mt-2 text-sm font-semibold text-[var(--red)]">
                Results correction pending after a voided ballot. Review private tallies, then
                publish again (or acknowledge) — public results stay unpublished until you do.
              </p>
            )}
            {typeof voting?.legacyKingQueenVoteCount === "number" &&
              voting.legacyKingQueenVoteCount > 0 && (
                <p className="mt-1 text-xs text-[var(--ink-soft)]">
                  Archived King/Queen history rows retained: {voting.legacyKingQueenVoteCount}.
                </p>
              )}
            <div className="mt-4 grid gap-3 md:grid-cols-3">
              <div className="rounded-xl border border-[var(--red)]/10 p-3">
                <p className="text-sm font-extrabold text-[var(--red)]">Visibility</p>
                <p className="text-sm text-[var(--ink-soft)]">
                  {voting?.visibility || "HIDDEN"} (default hidden)
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-secondary !min-h-10 !px-3 !text-sm"
                    onClick={() =>
                      patchVoting({ visibility: "REVEALED" }, "Voting revealed to attendees")
                    }
                  >
                    Reveal to attendees
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger !min-h-10 !px-3 !text-sm"
                    onClick={() =>
                      patchVoting(
                        { visibility: "HIDDEN", state: "CLOSED", resultsPublished: false },
                        "Voting hidden from public",
                      )
                    }
                  >
                    Hide again
                  </button>
                </div>
              </div>
              <div className="rounded-xl border border-[var(--red)]/10 p-3">
                <p className="text-sm font-extrabold text-[var(--red)]">Voting status</p>
                <p className="text-sm text-[var(--ink-soft)]">
                  {voting?.talentVotingState || "CLOSED"}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-primary !min-h-10 !px-3 !text-sm"
                    onClick={() => patchVoting({ state: "OPEN" }, "Voting opened")}
                  >
                    Open voting
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary !min-h-10 !px-3 !text-sm"
                    onClick={() => patchVoting({ state: "CLOSED" }, "Voting closed")}
                  >
                    Close voting
                  </button>
                </div>
              </div>
              <div className="rounded-xl border border-[var(--red)]/10 p-3">
                <p className="text-sm font-extrabold text-[var(--red)]">Results</p>
                <p className="text-sm text-[var(--ink-soft)]">
                  Published publicly: {voting?.resultsPublished ? "yes" : "no"}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-primary !min-h-10 !px-3 !text-sm"
                    onClick={() =>
                      patchVoting({ resultsPublished: true }, "Audience Choice results published")
                    }
                  >
                    Publish results
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary !min-h-10 !px-3 !text-sm"
                    onClick={() =>
                      patchVoting({ resultsPublished: false }, "Public results unpublished")
                    }
                  >
                    Unpublish
                  </button>
                  {voting?.resultsCorrectionPending && (
                    <button
                      type="button"
                      className="btn btn-secondary !min-h-10 !px-3 !text-sm"
                      onClick={() =>
                        patchVoting(
                          { acknowledgeResultsCorrection: true },
                          "Results correction acknowledged",
                        )
                      }
                    >
                      Acknowledge correction
                    </button>
                  )}
                </div>
              </div>
            </div>
            {voting?.privateResults && voting.privateResults.length > 0 && (
              <ul className="mt-4 space-y-1 text-sm">
                <li className="font-extrabold text-[var(--green)]">
                  Private tallies (organizer only; voided excluded)
                </li>
                {voting.privateResults.map((r) => (
                  <li key={r.groupId}>
                    {r.groupName}: {r.votes}
                    <span className="ml-2 font-mono text-xs text-[var(--ink-soft)]">
                      {r.groupId}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {voting?.ballotAudit && voting.ballotAudit.length > 0 && (
              <div className="mt-4 max-h-64 overflow-auto rounded-xl border border-[var(--red)]/10 p-3">
                <p className="text-sm font-extrabold text-[var(--green)]">
                  Ballot audit (who cast each entitlement)
                </p>
                <ul className="mt-2 space-y-1 text-xs text-[var(--ink-soft)]">
                  {voting.ballotAudit.map((b) => (
                    <li key={b.id}>
                      {b.attendeeName} → {b.groupName} ·{" "}
                      {b.castBy === "MANAGER"
                        ? `manager (${b.managerName || "—"})`
                        : "attendee self"}
                      {b.voidedAt ? ` · VOIDED (${b.voidedReason || "audit"})` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

        <section className="panel p-5">
          <h2 className="brand-mark text-2xl text-[var(--red)]">Audit log</h2>
          <div className="mt-4 max-h-80 space-y-2 overflow-auto text-sm">
            {logs.map((l) => (
              <div key={l.id} className="border-b border-[var(--red)]/5 py-2">
                <p>
                  <span className="text-[var(--red)]">
                    {new Date(l.createdAt).toLocaleString()}
                  </span>{" "}
                  · {l.actorLabel || "system"} · {l.action}
                </p>
                {l.detail && <p className="text-[var(--ink-soft)]">{l.detail}</p>}
              </div>
            ))}
          </div>
        </section>
      </div>
      <SiteFooter />
    </div>
  );
}

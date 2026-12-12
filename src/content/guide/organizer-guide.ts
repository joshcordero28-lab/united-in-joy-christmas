import type { GuideDocument } from "./types";

/** Organizer guide. Loaded only for ORGANIZER sessions (server-side / API). */
export const organizerGuide: GuideDocument = {
  id: "organizer",
  audience: "ORGANIZER",
  title: "Organizer guide",
  description:
    "Full walkthrough of the Organizer dashboard: guests, attendance, staff, talent show, Live Voting, and Live Grand Raffle.",
  sections: [
    {
      id: "org-dashboard",
      title: "Dashboard stats",
      summary: "What the top counters and live feed mean.",
      keywords: ["Registered", "Checked in", "Remaining", "Attendance", "Dashboard"],
      steps: [
        {
          title: "Open the dashboard",
          body: "Sign in at Organizer (/organizer) with an ORGANIZER account. Staff accounts are redirected away from this dashboard.",
        },
        {
          title: "Read the counters",
          body: "Tiles show Registered, Checked in, Remaining, Attendance %, Groups pending, and Removed. Checked-in numbers refresh from live attendance.",
        },
        {
          title: "Live check-in activity",
          body: "When stations are active, Live check-in activity lists recent scans with guest, result, staff label, and station. It auto-refreshes every few seconds.",
        },
        {
          title: "Jump to the door",
          body: "Use Check-in desk to open Staff check-in without logging out.",
        },
      ],
      links: [
        { label: "Organizer dashboard", href: "/organizer" },
        { label: "Staff check-in", href: "/staff" },
      ],
    },
    {
      id: "org-guests",
      title: "Viewing guests & searching",
      summary: "Browse and search the Attendees list.",
      keywords: ["Attendees", "Search", "Show removed", "party", "CSV"],
      steps: [
        {
          title: "Open Attendees",
          body: "Scroll to Attendees. Export buttons: CSV, Groups CSV, Audit CSV, and Check-in audit CSV.",
        },
        {
          title: "Search",
          body: "Use Search name, booking ref, ticket #, phone, email, then Search (or press Enter).",
        },
        {
          title: "Show removed",
          body: "Check Show removed to include soft-removed registrations in the list.",
        },
        {
          title: "Read a row",
          body: "Each card shows name, status, ticket/booking refs, check-in state, manager, and party size when relevant. Party members list under group bookings.",
        },
      ],
      links: [{ label: "Open Attendees on dashboard", href: "/organizer#guide-attendees" }],
    },
    {
      id: "org-registration",
      title: "Individual & group registrations",
      summary: "How guests register and how you approve tickets and talent groups.",
      keywords: ["Register", "Approve", "PENDING", "group", "talent", "Require approval"],
      steps: [
        {
          title: "Public registration",
          body: "Guests register on the public Register page (/register). Tickets issue automatically unless Event config has Require approval before ticket issue enabled.",
        },
        {
          title: "Approve pending tickets",
          body: "Pending guests show an Approve button in Attendees. Approving issues the ticket.",
        },
        {
          title: "Talent show groups",
          body: "Groups sign up via Talent Show (/competitions). Under Christmas Group Talent Show, use Approve, Reject, Set order, or Clear member review as needed.",
        },
        {
          title: "Event config",
          body: "Event config lets you edit Date label, Venue label, Capacity, Registration open, and Require approval before ticket issue, then Save config.",
        },
      ],
      pending:
        "There is no dedicated walk-in registration form on the Organizer or Staff dashboards. Same-day guests should use public Register (or an organizer can walk them through it). Marked Pending if a door-side walk-in UI is desired later.",
      links: [
        { label: "Public register", href: "/register" },
        { label: "Talent Show signup", href: "/competitions" },
        { label: "Organizer dashboard", href: "/organizer" },
      ],
    },
    {
      id: "org-tickets",
      title: "Tickets & Private Guest Codes",
      summary: "Re-send tickets, replace QR codes, and recover lost codes.",
      keywords: [
        "Re-send ticket",
        "Replace QR",
        "Private Guest Code",
        "Find My Ticket",
        "Group Private Guest Code",
      ],
      steps: [
        {
          title: "Re-send ticket",
          body: "On an ISSUED guest, tap Re-send ticket. This re-sends the existing ticket with the same Private Guest Code / QR (does not invent a new identity).",
        },
        {
          title: "Replace QR",
          body: "Replace QR invalidates the previous QR while keeping the same attendee, ticket number, and check-in. Confirm the warning dialog before continuing. Prefer Re-send if the guest only lost the confirmation message.",
        },
        {
          title: "Copy Private Guest Codes",
          body: "Lost-code recovery: search the guest, then Copy Private Guest Code (this guest → Find My Ticket) or Group Private Guest Code (booking → Find My Ticket / Manage). Codes are existing credentials — not regenerated by copy.",
        },
        {
          title: "Guest self-serve",
          body: "Guests use Find My Ticket (/find) with their Private Guest Code. Manage My Tickets uses the group code for the booking.",
        },
      ],
      note: "Never paste real guest codes into shared documents or chat. Show codes only on the Organizer Attendees screen when helping a guest.",
      links: [
        { label: "Find My Ticket", href: "/find" },
        { label: "Organizer dashboard", href: "/organizer" },
      ],
    },
    {
      id: "org-edit-delete",
      title: "Editing & removing registrations",
      summary: "Soft remove, restore, revoke, and permanent delete.",
      keywords: [
        "Remove attendee",
        "Restore",
        "Revoke",
        "Permanently Delete",
        "edit",
      ],
      steps: [
        {
          title: "Remove attendee (soft)",
          body: "Remove attendee soft-removes the registration after a confirmation that explains party and talent impacts. Status becomes REMOVED; party can be preserved.",
        },
        {
          title: "Restore",
          body: "With Show removed, use Restore on a removed guest.",
        },
        {
          title: "Revoke",
          body: "Revoke cancels an issued/pending ticket so it cannot check in.",
        },
        {
          title: "Permanently Delete",
          body: "Under Admin actions → Permanently Delete. Requires preview, a typed reason, confirming phrase DELETE, and extra confirmation when check-in or history exists. Cannot be undone from the dashboard. Other party members are not deleted.",
        },
      ],
      pending:
        "Inline editing of guest name/phone/email from the dashboard is Pending. Corrections today use remove/restore workflows or helping the guest re-register when appropriate.",
      links: [{ label: "Organizer Attendees", href: "/organizer" }],
    },
    {
      id: "org-attendance",
      title: "Attendance & check-in",
      summary: "Stations, scanning, manual check-in, duplicates, and reversing.",
      keywords: [
        "Check In Manually",
        "Reverse check-in",
        "station",
        "duplicate",
        "scan",
      ],
      steps: [
        {
          title: "Stations",
          body: "Each staff device sets a Station / device name at login. Multiple devices can work at once with independent sessions.",
        },
        {
          title: "Scanning",
          body: "Staff use Start continuous QR scan on /staff. Organizers can open Check-in desk for the same tools.",
        },
        {
          title: "Manual check-in (organizer)",
          body: "On an ISSUED guest who is not checked in, tap Check In Manually and confirm identity. Party members have their own Check In Manually / Reverse controls.",
        },
        {
          title: "Duplicates",
          body: "Repeat check-ins return Already Checked In (orange on staff). Possible duplicates lists shared email/phone clusters for review only — nothing merges automatically.",
        },
        {
          title: "Reverse check-in",
          body: "Reverse check-in (or Reverse on a party member) asks for a reason and clears check-in. Staff cannot reverse — organizers only.",
        },
        {
          title: "Real-time monitoring",
          body: "Watch Live check-in activity and the top counters. Export Check-in audit CSV for a full trail.",
        },
      ],
      links: [
        { label: "Staff check-in", href: "/staff" },
        { label: "Organizer dashboard", href: "/organizer" },
        { label: "Staff scanner colors", href: "/guide#staff-scanner-results" },
      ],
    },
    {
      id: "org-staff",
      title: "Staff management",
      summary: "Accounts, roles, simultaneous logins, activate/deactivate, revoke sessions.",
      keywords: [
        "Staff accounts",
        "Create account",
        "Deactivate",
        "Activate",
        "Revoke",
        "sessions",
      ],
      steps: [
        {
          title: "Create accounts",
          body: "Under Staff accounts & sessions, enter Username, Password (8+), Display name, role STAFF or ORGANIZER, then Create account.",
        },
        {
          title: "Simultaneous logins",
          body: "Each phone/tablet keeps an independent session. New logins never log out other devices.",
        },
        {
          title: "Activate / Deactivate",
          body: "Deactivate immediately cuts access and revokes that account’s sessions. Activate restores login ability.",
        },
        {
          title: "Revoke a session",
          body: "Under Active sessions, Revoke ends one device session (shows display name, station label, last seen).",
        },
        {
          title: "Monitor activity",
          body: "Use live check-in activity, Audit log, and CSV exports. Session last-seen updates while staff work.",
        },
      ],
      links: [{ label: "Organizer dashboard", href: "/organizer" }],
    },
    {
      id: "org-live-voting",
      title: "Live Voting",
      summary: "Timed polls with QR, countdown, projector, and winners.",
      keywords: [
        "Live Voting",
        "New poll",
        "Start Voting",
        "Close Voting Now",
        "projector",
        "QR",
        "countdown",
        "Add Choice",
        "Delete Poll",
      ],
      steps: [
        {
          title: "Create a poll",
          body: "In Live Voting, tap New poll. Enter Poll title, Minutes/Seconds duration (default often 1:00), and at least two Choices. Use + Add Choice for as many options as you need (there is no 24-choice cap). Create poll.",
        },
        {
          title: "Configure draft",
          body: "While draft: Save draft, reorder with Up/Down, + Add Choice, or Remove a choice (keep at least two to start voting). Choices are numbered in the current order. Duration shows as Duration: …",
        },
        {
          title: "Links & QR",
          body: "After create, open Links & QR: vote URL, projector URL, Open projector, Open guest page, on-screen QR, and Save QR.",
        },
        {
          title: "Start & countdown",
          body: "Tap Start Voting (duration). Phase becomes open. Live status shows Remaining with a server-synced countdown. Guests vote at /live-vote/[poll-id].",
        },
        {
          title: "Projector",
          body: "Open projector shows the live Top 3 for the room display, with the countdown, vote total, and a large SCAN TO VOTE QR on the right while voting is waiting or open. The board shows only the three choices with the most votes. A tie is labeled and is never announced as a winner. When voting closes, that QR is replaced with Voting Closed and the left side shows Final Results. The QR is the same guest vote link as Links & QR.",
        },
        {
          title: "Duplicate-vote prevention",
          body: "Each device/session is limited so the same voter cannot successfully vote twice on one poll (server enforced).",
        },
        {
          title: "Close & announce",
          body: "Close Voting Now ends early, or wait for the timer. The organizer Live status still lists every choice. The projector shows Final Results and, only when one choice is clearly first, a short gold celebration. A tie stays a tie. Use Duplicate for new round for the next heat.",
        },
        {
          title: "Delete a poll",
          body: "Tap Delete Poll, then confirm. Draft, closed, and completed polls can be deleted. An active poll must be closed first — Delete Poll stays unavailable until Close Voting Now. Deleting removes that poll’s choices, votes, and results. Other polls are not affected.",
        },
      ],
      note: "Use Live Voting for timed guest polls, talent rounds, guest awards, or other activities during the event.",
      links: [{ label: "Organizer Live Voting", href: "/organizer#guide-live-voting" }],
    },
    {
      id: "org-talent",
      title: "Talent show",
      summary: "Approve acts, set performance order, and review members.",
      keywords: [
        "Christmas Group Talent Show",
        "Approve",
        "Set order",
        "contestants",
      ],
      steps: [
        {
          title: "Manage contestants",
          body: "Christmas Group Talent Show lists groups with status, order, talent type, leader, and member flags. Approve / Reject / Set order / Clear member review.",
        },
        {
          title: "Guest voting during the show",
          body: "For timed guest polls during talent rounds, use Live Voting (create a poll, start it, open the projector). There is no separate talent-voting screen on the organizer dashboard.",
        },
      ],
      pending:
        "A separate judged “talent show rankings” UI beyond Live Voting winners is Pending. Announce any judged overall winner outside the app if needed.",
      links: [
        { label: "Organizer dashboard", href: "/organizer" },
        { label: "Talent Show signup", href: "/competitions" },
        { label: "Live Voting", href: "/organizer#guide-live-voting" },
      ],
    },
    {
      id: "org-live-raffle",
      title: "Live Grand Raffle",
      summary: "Create prizes, set eligibility, run synced draws, and announce winners on the public screen.",
      keywords: [
        "Live Grand Raffle",
        "raffle",
        "prize",
        "draw",
        "eligible",
        "redraw",
        "claimed",
        "/raffle/live",
        "presentation",
        "QR",
      ],
      steps: [
        {
          title: "Open Live Grand Raffle",
          body: "On the Organizer dashboard, scroll to Live Grand Raffle (organizer-only — staff never see this section or its APIs).",
        },
        {
          title: "Configure eligibility",
          body: "Choose Checked-in only (default) or All registered guests. Keep Exclude previous winners on unless you intentionally allow repeats. Animation duration is 8–12 seconds.",
        },
        {
          title: "Add prizes",
          body: "Create prizes with name, quantity, and optional JPEG/PNG/WebP image (size-limited). Select a prize with remaining quantity before starting a draw.",
        },
        {
          title: "Public screen & QR",
          body: "Copy the public link or Save QR for /raffle/live. Open presentation on the projector/LED. The presentation screen shows the same raffle QR on the right for the whole draw. Guests need no login and no Private Guest Code.",
        },
        {
          title: "Start draw",
          body: "Tap Start draw for selected prize. The server picks the winner with crypto-secure RNG and broadcasts a shared timeline. All screens show the same countdown → name shuffle → reveal.",
        },
        {
          title: "Confirm, claim, or redraw",
          body: "After reveal, Confirm / announce winner. Mark claimed when the prize is collected. To redraw (absent/disqualified), enter a mandatory reason — the prior result is voided and a new draw starts.",
        },
        {
          title: "Exclusions & reset",
          body: "Search guests and exclude with a recorded reason. Reset raffle requires typing RESET RAFFLE; it clears draws/exclusions but keeps prize definitions.",
        },
      ],
      note: "Guest category filters are not available in this event’s data model — use registered vs checked-in and manual exclusions.",
      links: [
        { label: "Organizer Live Raffle", href: "/organizer#guide-live-raffle" },
        { label: "Public raffle screen", href: "/raffle/live" },
      ],
    },
    {
      id: "org-awards",
      title: "Awards",
      summary: "How awards work today vs Pending dedicated award categories.",
      keywords: ["awards", "King", "Queen", "guest awards", "categories", "raffle"],
      steps: [
        {
          title: "Guest awards via Live Voting",
          body: "Create a Live Voting poll titled for the award, add nominees as Choices, Start Voting, show the projector, then announce the Winner from Live status.",
        },
        {
          title: "Grand raffle prizes",
          body: "Use Live Grand Raffle for physical prize draws among eligible guests (checked-in by default).",
        },
      ],
      pending:
        "Dedicated awards categories with built-in guest award voting (and legacy King/Queen self-vote UI) are Pending / archived. King/Queen history may still appear as archived counts; do not treat that UI as active.",
      links: [
        { label: "Live Voting on dashboard", href: "/organizer#guide-live-voting" },
        { label: "Live Grand Raffle", href: "/organizer#guide-live-raffle" },
      ],
    },
    {
      id: "org-security",
      title: "Security & troubleshooting",
      summary: "Unauthorized access, bad QR, connectivity, interrupted flows.",
      keywords: ["unauthorized", "QR", "connectivity", "session", "revoke", "security"],
      callouts: [
        {
          label: "Unauthorized access",
          body: "Organizer APIs require an ORGANIZER session. Deactivate accounts or Revoke sessions under Staff accounts & sessions. Staff cannot open organizer-only tools.",
        },
        {
          label: "Invalid QR / ticket",
          body: "Staff see red feedback with server errors (not found, revoked, removed, not issued). Use search/manual entry or re-issue via Re-send / Replace QR after verifying identity.",
        },
        {
          label: "Connectivity",
          body: "The app is public HTTPS — staff phones can use any Wi‑Fi or mobile data (no shared venue network required). Every check-in and vote needs a live connection; there is no offline mode. Staff should wait for server confirmation. Retry after reconnecting; duplicates stay blocked.",
        },
        {
          label: "Interrupted check-in",
          body: "If a scan was uncertain, search the guest — checked-in guests show as already in. Use Reverse check-in only when correcting a real mistake.",
        },
        {
          label: "Interrupted voting",
          body: "Live Voting uses the server clock. Re-open Links & QR / projector. Close Voting Now if needed, then Duplicate for new round.",
        },
      ],
      links: [
        { label: "Organizer dashboard", href: "/organizer" },
        { label: "Staff guide", href: "/guide#staff-getting-started" },
      ],
    },
    {
      id: "org-event-day",
      title: "Event-day quick reference (organizer)",
      summary: "Door ops plus voting, winners, and closing registration.",
      keywords: ["quick", "event day", "announce", "close registration"],
      callouts: [
        {
          label: "Prepare stations",
          body: "Create/activate staff accounts. Have each phone open the HTTPS Staff link on its own Wi‑Fi or mobile data, sign in once per device, name stations, and test one QR scan at the entrance before doors open. Open Live check-in activity.",
        },
        {
          label: "Check-in arrivals",
          body: "Monitor counters and live feed; use Check-in desk or Attendees → Check In Manually as needed.",
        },
        {
          label: "Guests without QR / walk-ins",
          body: "Help via Find guest or ticket number. True walk-in registration is Pending — use public Register if they are new.",
        },
        {
          label: "Duplicates",
          body: "Trust Already Checked In; reverse only when correcting. Review Possible duplicates for data cleanup, not automatic merges.",
        },
        {
          label: "Start / manage Live Voting",
          body: "New poll → + Add Choice as needed → Start Voting → Open projector → Close Voting Now or wait out timer → announce Winner / Tie. Delete Poll after closing a finished round if you no longer need it.",
        },
        {
          label: "Announce winners",
          body: "Read the Live Voting result (Winner / Tie / No votes cast). For physical prizes, run Live Grand Raffle and Confirm / announce on the public screen.",
        },
        {
          label: "Live Grand Raffle",
          body: "Add prizes → open /raffle/live on the projector → Start draw → Confirm winner → Mark claimed. Redraw only with a written reason.",
        },
        {
          label: "Close registration & review attendance",
          body: "Event config → uncheck Registration open → Save config. Review Checked in / Attendance %, export CSVs and Audit log.",
        },
        {
          label: "Technical issues",
          body: "Revoke stuck sessions, retest camera on /staff, confirm Live Voting links use this host, check Audit log.",
        },
      ],
      links: [
        { label: "Organizer dashboard", href: "/organizer" },
        { label: "Staff check-in", href: "/staff" },
      ],
    },
  ],
};

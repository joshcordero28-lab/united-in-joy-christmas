import type { GuideDocument } from "./types";

/** Staff-only guide. Never import organizer-only content into this module. */
export const staffGuide: GuideDocument = {
  id: "staff",
  audience: "STAFF",
  title: "Staff guide",
  description:
    "How to sign in, scan tickets, and check guests in at the door. Written for check-in staff.",
  sections: [
    {
      id: "staff-getting-started",
      title: "Getting started",
      summary: "Sign in at the check-in desk and set up your phone or tablet.",
      keywords: ["login", "sign in", "dashboard", "station", "camera", "permission"],
      steps: [
        {
          title: "Open the Staff page",
          body: "Go to Staff check-in (/staff). Use the same Wi‑Fi or network the event uses so the scanner stays online.",
        },
        {
          title: "Name your station",
          body: "On the sign-in form, fill in Station / device name (for example “Door A · iPad”). This label shows in live activity so organizers know which desk handled a guest.",
        },
        {
          title: "Sign in",
          body: "Enter the Username and Password your organizer gave you, then tap Sign in. After login you see your name, role, and station at the top.",
        },
        {
          title: "Update the station later (optional)",
          body: "Use the Station name field and Save if you move desks. You should see “Station set to …” when it saves.",
        },
        {
          title: "Allow the camera",
          body: "Tap Start continuous QR scan. When the browser asks for camera access, choose Allow. Use the rear camera when possible. Tap Stop camera when you take a break.",
        },
      ],
      bullets: [
        "You stay signed in on this device until you tap Log out, an organizer revokes the session, or your account is deactivated.",
        "Another staff phone can sign in at the same time — new logins do not kick you out.",
        "Optional Audio checkbox plays short tones: success, already checked in, or invalid.",
      ],
      links: [{ label: "Open Staff check-in", href: "/staff" }],
    },
    {
      id: "staff-check-in",
      title: "Guest check-in",
      summary: "Scan QR codes, enter ticket numbers, or search by name.",
      keywords: [
        "scan",
        "QR",
        "manual",
        "search",
        "group",
        "party",
        "ticket",
        "Check In",
      ],
      steps: [
        {
          title: "Scan a ticket QR",
          body: "With Start continuous QR scan running, hold the guest’s ticket QR in the frame. The camera stays on after each scan. Wait for Confirming with server… — success only appears after the server confirms.",
        },
        {
          title: "Individual guests",
          body: "Each person has their own ticket. Scan or check them in one at a time.",
        },
        {
          title: "Group / party bookings",
          body: "Parties share a booking but each member still checks in separately. After a search, party members appear under the guest with their own Check In buttons.",
        },
        {
          title: "Manual ticket entry (backup)",
          body: "If the QR will not scan, open Ticket number or ticket link (backup if QR won’t scan). Paste a ticket number like UIJ2026-00425-01 or the full ticket link, then tap Check In Manually.",
        },
        {
          title: "Find guest · manual check-in",
          body: "Use Search name or ticket # under Find guest · manual check-in, then Search. Only issued tickets appear. Tap Check In for that guest (or a party member).",
        },
        {
          title: "Guests without a ticket on their phone",
          body: "Ask for their name or ticket number and use search or manual entry. If they never registered, they will not appear — escalate to an organizer (there is no staff walk-in registration screen).",
        },
      ],
      note: "Never mark success from a QR decode alone. Always wait for the green confirmation panel.",
      pending:
        "Dedicated walk-in registration for brand-new guests at the door is Pending. Today guests must already be registered (public Register page) before staff can check them in.",
      links: [{ label: "Open Staff check-in", href: "/staff" }],
    },
    {
      id: "staff-scanner-results",
      title: "Scanner results (colors & messages)",
      summary: "Green, orange, and red panels match the real Staff check-in screen.",
      keywords: [
        "green",
        "orange",
        "red",
        "Already checked in",
        "Invalid",
        "Checked in",
        "feedback",
      ],
      steps: [
        {
          title: "Green — success",
          body: "Border and background turn green. Message: “Checked in: [Guest Name]”. Guest panel shows the name, Ticket … when available, and a status line like “Checked in · qr · [time]” or “Checked in · manual · [time]”. A short high tone plays if Audio is on.",
        },
        {
          title: "Orange — already checked in",
          body: "Orange panel. Status uses the server message “Already Checked In”, often shown as “Already checked in via qr|manual at [time] by [staff]” when details are available. The guest is not checked in again. A mid tone plays if Audio is on.",
        },
        {
          title: "Red — invalid or unsuccessful",
          body: "Red panel. Examples from the server include “Invalid / unrecognized ticket”, “Ticket not found.”, “Ticket revoked.”, “Ticket removed.”, “Ticket not yet issued.”, “Invalid ticket number…”, or “Network error — tap Retry. Duplicate check-ins stay blocked.” A low tone plays if Audio is on. For manual entry failures you may see Retry last manual entry.",
        },
        {
          title: "While waiting",
          body: "The panel shows “Confirming with server…” until the response arrives. The empty state text reads: “Scan a ticket QR — green = checked in, orange = already in, red = invalid.”",
        },
      ],
      bullets: [
        "Live counters at the top (Registered, Checked in, Remaining, Attendance %) refresh every few seconds.",
        "Recent activity lists recent check-ins across stations.",
      ],
    },
    {
      id: "staff-troubleshooting",
      title: "Troubleshooting",
      summary: "Common door problems and when to call an organizer.",
      keywords: [
        "camera",
        "permission",
        "QR",
        "not found",
        "internet",
        "session",
        "expired",
        "escalate",
      ],
      callouts: [
        {
          label: "Camera won’t start",
          body: "Refresh the page, tap Start continuous QR scan again, and Allow camera permission. Close other apps using the camera. Prefer HTTPS and a modern mobile browser.",
        },
        {
          label: "QR not recognized",
          body: "Improve lighting, hold steady, try the rear camera. Fall back to ticket number / link entry or Find guest · manual check-in.",
        },
        {
          label: "Guest not found",
          body: "Confirm spelling and ticket number. Only ISSUED tickets appear in staff search. Pending, revoked, or removed guests need an organizer.",
        },
        {
          label: "Already checked in",
          body: "Trust the orange result — do not force a second check-in. If the wrong person was scanned, escalate; only organizers can Reverse check-in.",
        },
        {
          label: "Slow or no internet",
          body: "Wait for Confirming with server…. On network errors use Retry last manual entry when offered. Do not assume success offline.",
        },
        {
          label: "Session expired / signed out",
          body: "Sign in again with Username and Password. If login fails after an organizer deactivated the account or revoked the session, contact them.",
        },
        {
          label: "When to escalate",
          body: "Escalate to an organizer for: reverse check-in, remove/restore registrations, approve pending tickets, Private Guest Codes, staff accounts, live voting, or anything that needs the Organizer dashboard.",
        },
      ],
      links: [{ label: "Back to Staff check-in", href: "/staff" }],
    },
    {
      id: "staff-event-day",
      title: "Event-day quick reference",
      summary: "Fast checklist for doors and stations.",
      keywords: ["quick", "event day", "station", "duplicate", "walk-in"],
      callouts: [
        {
          label: "Prepare stations",
          body: "Charge devices, open /staff, set Station / device name, Sign in, Start continuous QR scan, Allow camera, confirm Audio if desired, glance at live counters.",
        },
        {
          label: "Check-in arrivals",
          body: "Scan QR → wait for green “Checked in: …”. Keep the camera running for the next guest.",
        },
        {
          label: "Guests without QR",
          body: "Manual ticket number/link or Find guest · manual check-in → Check In.",
        },
        {
          label: "Duplicates",
          body: "Orange “Already checked in…” — do not re-scan for a second success. Call organizer if correction is needed.",
        },
        {
          label: "Walk-ins (not yet registered)",
          body: "Pending as a staff tool. Ask an organizer; guests normally use the public Register page first.",
        },
        {
          label: "Technical issues",
          body: "Retry camera, switch to manual entry, check Wi‑Fi, re-login. Escalate if still blocked.",
        },
      ],
      links: [{ label: "Staff check-in", href: "/staff" }],
    },
  ],
};

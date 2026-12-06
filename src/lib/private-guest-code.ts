import type { TicketStatus } from "@prisma/client";

/**
 * Individual Private Guest Code shown in organizer UI, registration recovery,
 * and Find My Ticket for a single guest. Same value as Attendee.ticketToken.
 * Soft-removed / revoked tickets are not revealed (token may already be rotated).
 */
export function privateGuestCodeForAttendee(attendee: {
  status: TicketStatus | string;
  ticketToken: string | null | undefined;
}): string | null {
  if (!attendee.ticketToken) return null;
  if (attendee.status === "ISSUED" || attendee.status === "PENDING") {
    return attendee.ticketToken;
  }
  return null;
}

/**
 * Group Private Guest Code for Find My Ticket / Manage on the whole booking.
 * Same value as RegistrationParty.managerToken.
 */
export function groupPrivateGuestCodeForParty(party: {
  managerToken: string | null | undefined;
}): string | null {
  return party.managerToken || null;
}

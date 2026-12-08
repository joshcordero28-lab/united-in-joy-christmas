import type { StaffRole } from "@prisma/client";
import { GUIDE_LAST_UPDATED, type GuideDocument } from "./types";
import { staffGuide } from "./staff-guide";
import { organizerGuide } from "./organizer-guide";

export { GUIDE_LAST_UPDATED, staffGuide, organizerGuide };
export type { GuideDocument, GuideSection, GuideAudience } from "./types";

/**
 * Role-filtered guides. Staff never receive organizer documents.
 * Organizers receive both (staff first for door ops, then organizer).
 */
export function guidesForRole(role: StaffRole): GuideDocument[] {
  if (role === "ORGANIZER") {
    return [staffGuide, organizerGuide];
  }
  return [staffGuide];
}

export function guideIdsForRole(role: StaffRole): string[] {
  return guidesForRole(role).map((g) => g.id);
}

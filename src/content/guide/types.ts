export type GuideAudience = "STAFF" | "ORGANIZER";

export type GuideStep = {
  title?: string;
  body: string;
};

export type GuideLink = {
  label: string;
  href: string;
};

export type GuideSection = {
  id: string;
  title: string;
  summary: string;
  /** Search keywords (names, button labels, synonyms). */
  keywords?: string[];
  steps?: GuideStep[];
  bullets?: string[];
  note?: string;
  pending?: string;
  links?: GuideLink[];
  /** Compact callouts for event-day reference. */
  callouts?: { label: string; body: string }[];
};

export type GuideDocument = {
  id: string;
  audience: GuideAudience;
  title: string;
  description: string;
  sections: GuideSection[];
};

export const GUIDE_LAST_UPDATED = "2026-12-12";

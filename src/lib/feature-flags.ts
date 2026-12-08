/**
 * Product feature flags. Defaults are intentional for the current event.
 *
 * Audience Choice (talent-group ballot) is OFF for this event.
 * Re-enable by setting AUDIENCE_CHOICE_ENABLED=true (or "1") in the environment,
 * then restart the app. Models, votes, and migrations are preserved.
 */
export function isAudienceChoiceEnabled(): boolean {
  const raw = (process.env.AUDIENCE_CHOICE_ENABLED || "").trim().toLowerCase();
  return raw === "true" || raw === "1" || raw === "yes" || raw === "on";
}

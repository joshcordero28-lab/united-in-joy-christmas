import { getEventConfig } from "./event";
import { isAudienceChoiceEnabled } from "./feature-flags";

export type PublicVotingGate = {
  visible: boolean;
  open: boolean;
  resultsPublished: boolean;
  /** False when the Audience Choice product feature is disabled for this deploy. */
  featureEnabled: boolean;
};

/**
 * Server-side gate for attendee-facing Audience Choice voting.
 * When the feature flag is off, always fully hidden (404s / no nav) regardless of
 * organizer reveal settings. Does not expose raw config objects to public JSON.
 */
export async function getPublicVotingGate(): Promise<PublicVotingGate> {
  const featureEnabled = isAudienceChoiceEnabled();
  if (!featureEnabled) {
    return {
      featureEnabled: false,
      visible: false,
      open: false,
      resultsPublished: false,
    };
  }

  const event = await getEventConfig();
  const visible = event.talentVotingVisibility === "REVEALED";
  return {
    featureEnabled: true,
    visible,
    open: visible && event.talentVotingState === "OPEN",
    resultsPublished: visible && event.talentResultsPublished,
  };
}

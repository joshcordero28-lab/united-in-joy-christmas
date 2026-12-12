import { Prisma } from "@prisma/client";
import { getEventConfig } from "./event";
import { isAudienceChoiceEnabled } from "./feature-flags";

/** Hold the event row so a close cannot commit between the open check and the ballot insert. */
export async function lockEventConfigRow(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "EventConfig" WHERE id = 'default' FOR UPDATE`;
}

export async function talentVotingAcceptsBallots(
  tx: Prisma.TransactionClient,
): Promise<boolean> {
  if (!isAudienceChoiceEnabled()) return false;
  const event = await tx.eventConfig.findUnique({
    where: { id: "default" },
    select: { talentVotingVisibility: true, talentVotingState: true },
  });
  return (
    event?.talentVotingVisibility === "REVEALED" && event.talentVotingState === "OPEN"
  );
}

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

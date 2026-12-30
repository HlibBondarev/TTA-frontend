import type { EventDefinitionLookup } from "../db/ttaDatabase";

/** Rules of an event definition that older API responses and stored records may lack. */
export type EventDefinitionMetadata = Pick<
  EventDefinitionLookup,
  | "foulImpact"
  | "penaltyDurationSeconds"
  | "isTeamEvent"
  | "possessionChange"
  | "isOwnGoal"
>;

/**
 * Takes over the rules of an event definition that are known. A missing rule gets no key, so that a
 * record of an older source stays distinguishable from one that says "no".
 */
export const pickKnownMetadata = ({
  foulImpact,
  penaltyDurationSeconds,
  isTeamEvent,
  possessionChange,
  isOwnGoal,
}: EventDefinitionMetadata): EventDefinitionMetadata => ({
  ...(foulImpact !== undefined && { foulImpact }),
  ...(penaltyDurationSeconds !== undefined && { penaltyDurationSeconds }),
  ...(isTeamEvent !== undefined && { isTeamEvent }),
  ...(possessionChange !== undefined && { possessionChange }),
  ...(isOwnGoal !== undefined && { isOwnGoal }),
});

import type {
  StudioDraftEvent,
  StudioEventDefinition,
} from "../types/studioEngineTypes";

/**
 * What an event means for a match. The match snapshot tells it for every sport, so nothing in here
 * knows the id or the name of an event.
 */

export type DefinitionIndex = ReadonlyMap<string, StudioEventDefinition>;

export const indexDefinitions = (
  definitions: readonly StudioEventDefinition[],
): DefinitionIndex =>
  new Map(definitions.map((definition) => [definition.id, definition]));

/**
 * Tells whether an event changes the score or repeats a change of it for the other team. Such an
 * event is a goal itself, so it cannot be what led to one.
 */
export const isScoringDefinition = (
  definition: StudioEventDefinition | undefined,
): boolean => definition !== undefined && definition.score > 0;

export const isScoringEvent = (
  { eventDefinitionId }: Pick<StudioDraftEvent, "eventDefinitionId">,
  definitionsById: DefinitionIndex,
): boolean => isScoringDefinition(definitionsById.get(eventDefinitionId));

/**
 * Tells whether an event only repeats a goal of the opponent from the view of the team that let it
 * in. An own goal is none, because the opponent has no event for it.
 */
export const isConcededDefinition = (
  definition: StudioEventDefinition,
): boolean =>
  isScoringDefinition(definition) &&
  !definition.isPositive &&
  !definition.isOwnGoal;

/**
 * Name of an event for the reviewer. A sport may call a goal and the same goal of the team that let
 * it in alike, so nobody could tell them apart in a list.
 *
 * @param definitions - All event definitions of the match.
 */
export const getEventLabel = (
  definition: StudioEventDefinition,
  definitions: readonly StudioEventDefinition[],
): string => {
  const { name } = definition;
  const isAmbiguous =
    isConcededDefinition(definition) &&
    definitions.some((other) => other.isPositive && other.name === name);
  return isAmbiguous ? `${name} Conceded` : name;
};

/** Names an event of a draft. */
export type EventLabeler = (
  event: Pick<StudioDraftEvent, "eventDefinitionId" | "eventName">,
) => string;

/** An event whose definition the match does not know keeps the name that the engine gave it. */
export const createEventLabeler = (
  definitions: readonly StudioEventDefinition[],
): EventLabeler => {
  const labels = new Map(
    definitions.map((definition) => [
      definition.id,
      getEventLabel(definition, definitions),
    ]),
  );
  return ({ eventDefinitionId, eventName }) =>
    labels.get(eventDefinitionId) ?? eventName;
};

import { describe, expect, it } from "vitest";
import {
  createEventLabeler,
  getEventLabel,
  indexDefinitions,
  isConcededDefinition,
  isScoringDefinition,
  isScoringEvent,
} from "../utils/eventDefinitionRules";
import {
  COURTBALL_DEFINITIONS,
  COURTBALL_IDS,
} from "./fixtures/syntheticSport";
import {
  WATER_POLO_DEFINITIONS,
  WATER_POLO_EVENT_IDS,
} from "./fixtures/waterPoloCatalog";

const getNames = (
  definitions: typeof WATER_POLO_DEFINITIONS,
  isWanted: (definition: (typeof WATER_POLO_DEFINITIONS)[number]) => boolean,
) => definitions.filter(isWanted).map(({ shortName }) => shortName);

describe("scoring events", () => {
  it("are those with a score, for either team", () => {
    expect(getNames(WATER_POLO_DEFINITIONS, isScoringDefinition)).toEqual([
      "G",
      "GC",
      "OG",
    ]);
    expect(isScoringDefinition(undefined)).toBe(false);
  });

  it("repeat a goal of the opponent if they are negative and no own goal", () => {
    expect(getNames(WATER_POLO_DEFINITIONS, isConcededDefinition)).toEqual([
      "GC",
    ]);
  });

  it("are found by the definition of an event", () => {
    const definitionsById = indexDefinitions(COURTBALL_DEFINITIONS);
    const isScoring = (eventDefinitionId: string) =>
      isScoringEvent({ eventDefinitionId }, definitionsById);

    expect(isScoring(COURTBALL_IDS.longBasket)).toBe(true);
    expect(isScoring(COURTBALL_IDS.basketAgainst)).toBe(true);
    expect(isScoring(COURTBALL_IDS.rebound)).toBe(false);
    expect(isScoring(WATER_POLO_EVENT_IDS.goal)).toBe(false);
  });
});

describe("label of an event", () => {
  const getLabels = (definitions: typeof WATER_POLO_DEFINITIONS) =>
    definitions
      .filter(isScoringDefinition)
      .map((definition) => getEventLabel(definition, definitions));

  it("tells a goal from the same goal of the other team", () => {
    expect(getLabels(WATER_POLO_DEFINITIONS)).toEqual([
      "Goal",
      "Goal Conceded",
      "Own Goal",
    ]);
  });

  it("does so for every sport, and only where two events have one name", () => {
    expect(getLabels(COURTBALL_DEFINITIONS)).toEqual([
      "Basket",
      "Basket Conceded",
      "Long Basket",
      "Long Basket Against",
      "Own Basket",
    ]);
  });

  it("leaves a conceded goal alone if no positive event shares its name", () => {
    const conceded = WATER_POLO_DEFINITIONS.filter(isConcededDefinition);

    expect(getLabels(conceded)).toEqual(["Goal"]);
  });

  it("is the name of the engine if the match does not know the definition", () => {
    const labelEvent = createEventLabeler(COURTBALL_DEFINITIONS);

    expect(
      labelEvent({
        eventDefinitionId: COURTBALL_IDS.basketAgainst,
        eventName: "Basket",
      }),
    ).toBe("Basket Conceded");
    expect(
      labelEvent({ eventDefinitionId: "unknown", eventName: "Free Throw" }),
    ).toBe("Free Throw");
  });
});

import { describe, expect, it } from "vitest";
import {
  pickKnownMetadata,
  type EventDefinitionMetadata,
} from "../../utils/eventDefinitionMetadata";

describe("pickKnownMetadata", () => {
  it("should take over every rule, even one that says no", () => {
    const rules: Required<EventDefinitionMetadata> = {
      foulImpact: "None",
      penaltyDurationSeconds: null,
      isTeamEvent: false,
      possessionChange: "None",
      isOwnGoal: false,
    };

    expect(pickKnownMetadata(rules)).toEqual(rules);
  });

  it("should not add keys for rules that are not known", () => {
    const picked = pickKnownMetadata({
      possessionChange: "Gained",
      isOwnGoal: undefined,
    });

    expect(Object.keys(picked)).toEqual(["possessionChange"]);
    expect(Object.keys(pickKnownMetadata({}))).toEqual([]);
  });

  it("should leave out everything else of a definition", () => {
    const definition = { id: "def-1", name: "Goal", isOwnGoal: true };

    expect(pickKnownMetadata(definition)).toEqual({ isOwnGoal: true });
  });
});

import { describe, expect, it } from "vitest";
import * as protocolConstants from "../utils/protocolConstants";
import { WATER_POLO_ID_PREFIX } from "./fixtures/waterPoloCatalog";

/** Text of every production file of Match Studio by its path. */
const SOURCES = import.meta.glob<string>(
  ["../**/*.{ts,tsx}", "!../tests/**"],
  { query: "?raw", import: "default", eager: true },
);
/** The paper protocol of one federation is the only thing that belongs to one sport. */
const PROTOCOL_FILE = "../utils/protocolConstants.ts";

const findFiles = (pattern: RegExp): string[] =>
  Object.entries(SOURCES)
    .filter(([, source]) => pattern.test(source))
    .map(([path]) => path);

describe("production files of Match Studio", () => {
  it("are all read by this test", () => {
    const paths = Object.keys(SOURCES);

    expect(paths.length).toBeGreaterThan(50);
    expect(paths).toEqual(
      expect.arrayContaining([
        PROTOCOL_FILE,
        "../components/FinalReviewStep.tsx",
        "../hooks/useSubstitutionPass.ts",
        "../types/studioEngineTypes.ts",
        "../utils/rosterStatusUtils.ts",
      ]),
    );
    expect(paths.filter((path) => path.includes("/tests/"))).toEqual([]);
  });

  it("know no system id of water polo outside the paper protocol", () => {
    expect(findFiles(new RegExp(WATER_POLO_ID_PREFIX, "i"))).toEqual([
      PROTOCOL_FILE,
    ]);
  });

  it("do not bring back the tables of water polo events and positions", () => {
    expect(
      findFiles(
        /WATER_POLO_EVENT_IDS|GOALKEEPER_POSITION_ID|\bisGoalRole\b|eventDefinitionIds/,
      ),
    ).toEqual([]);
  });
});

describe("ids of the paper protocol", () => {
  it("are only offered by the action code that stands for them", () => {
    const { EVENT_DEFINITION_ID_BY_ACTION: idsByAction, ...others } =
      protocolConstants;

    expect(JSON.stringify(others)).not.toContain(WATER_POLO_ID_PREFIX);
    expect(
      Object.entries(idsByAction).map(
        ([action, id]) =>
          `${action} ${id?.replace(WATER_POLO_ID_PREFIX, "") ?? "–"}`,
      ),
    ).toEqual(
      expect.arrayContaining([
        "Г 57",
        "В 73",
        "ВЗ 80",
        "БЗ 80",
        "ЧК 80",
        "П 79",
        "НР 86",
        "ТА 85",
        "ЖК –",
      ]),
    );
  });
});

import type {
  CapColor,
  ProtocolActionCode,
  ProtocolChecksumName,
} from "../types/studioEngineTypes";

/**
 * The paper protocol of the Ukrainian Water Polo Federation (FWP Ukraine). Nothing in this file
 * applies to another sport or federation.
 */

export const CAP_COLORS: readonly CapColor[] = ["white", "blue"];

export const ACTION_GOAL: ProtocolActionCode = "Г";
export const ACTION_PENALTY: ProtocolActionCode = "П";
export const ACTION_UNREALIZED_PENALTY: ProtocolActionCode = "НР";
export const ACTION_TIMEOUT: ProtocolActionCode = "ТА";
export const ACTION_UNKNOWN: ProtocolActionCode = "UNKNOWN";

/** Action codes of the FWP Ukraine protocol (column "Дія") in the order of the selector. */
export const PROTOCOL_ACTIONS: readonly {
  code: ProtocolActionCode;
  label: string;
}[] = [
  { code: ACTION_GOAL, label: "Г – Goal" },
  { code: "В", label: "В – Exclusion" },
  { code: "ВЗ", label: "ВЗ – Exclusion with substitution" },
  { code: "БЗ", label: "БЗ – Exclusion without substitution" },
  { code: "ЧК", label: "ЧК – Red card" },
  { code: ACTION_PENALTY, label: "П – Penalty foul" },
  { code: ACTION_UNREALIZED_PENALTY, label: "НР – Unrealized penalty" },
  { code: ACTION_TIMEOUT, label: "ТА – Timeout" },
  { code: "ЖК", label: "ЖК – Yellow card" },
  { code: ACTION_UNKNOWN, label: "UNKNOWN – Unreadable" },
];

/**
 * System event definitions of TTA that the action codes of this protocol stand for.
 *
 * They only translate the handwritten codes of the Ukrainian Water Polo Federation, which no
 * database knows. They must stay private to this file: what an event means for a match comes from
 * its definition in the match snapshot (`eventDefinitionRules.ts`), for every sport alike.
 */
const FWP_UKRAINE_EVENT_IDS = {
  goal: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f57",
  exclusion: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f73",
  penaltyCommitted: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f79",
  redCard: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f80",
  timeout: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f85",
  penaltyMissed: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f86",
} as const;

/** System event definition recorded for each action code; `null` when TTA has no such event. */
export const EVENT_DEFINITION_ID_BY_ACTION: Readonly<
  Record<ProtocolActionCode, string | null>
> = {
  Г: FWP_UKRAINE_EVENT_IDS.goal,
  В: FWP_UKRAINE_EVENT_IDS.exclusion,
  ВЗ: FWP_UKRAINE_EVENT_IDS.redCard,
  БЗ: FWP_UKRAINE_EVENT_IDS.redCard,
  ЧК: FWP_UKRAINE_EVENT_IDS.redCard,
  П: FWP_UKRAINE_EVENT_IDS.penaltyCommitted,
  НР: FWP_UKRAINE_EVENT_IDS.penaltyMissed,
  ТА: FWP_UKRAINE_EVENT_IDS.timeout,
  ЖК: null,
  UNKNOWN: null,
};

export const DISQUALIFICATION_ACTIONS: ReadonlySet<ProtocolActionCode> =
  new Set(["ВЗ", "БЗ", "ЧК"]);

export const TEAM_ACTIONS: ReadonlySet<ProtocolActionCode> = new Set([
  ACTION_TIMEOUT,
]);

/** The four deterministic checksums in report order. */
export const PROTOCOL_CHECKSUMS: readonly {
  name: ProtocolChecksumName;
  label: string;
  description: string;
}[] = [
  {
    name: "clock_monotonic",
    label: "Clock Order",
    description: "Clocks are readable and count down within every period.",
  },
  {
    name: "running_score_continuity",
    label: "Running Score",
    description: "Every goal continues the score up to the result table.",
  },
  {
    name: "player_goal_tallies",
    label: "Player Goals",
    description: "Goals match the tally marks of the roster tables.",
  },
  {
    name: "player_foul_counts",
    label: "Player Fouls",
    description: "Fouls match the roster marks and the disqualification rules.",
  },
];

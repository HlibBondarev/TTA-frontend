import type {
  CapColor,
  ProtocolActionCode,
  ProtocolChecksumName,
} from "../types/studioEngineTypes";
import { WATER_POLO_EVENT_IDS } from "./eventDefinitionIds";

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

/** System event definition recorded for each action code; `null` when TTA has no such event. */
export const EVENT_DEFINITION_ID_BY_ACTION: Readonly<
  Record<ProtocolActionCode, string | null>
> = {
  Г: WATER_POLO_EVENT_IDS.goal,
  В: WATER_POLO_EVENT_IDS.exclusion,
  ВЗ: WATER_POLO_EVENT_IDS.redCard,
  БЗ: WATER_POLO_EVENT_IDS.redCard,
  ЧК: WATER_POLO_EVENT_IDS.redCard,
  П: WATER_POLO_EVENT_IDS.penaltyCommitted,
  НР: WATER_POLO_EVENT_IDS.penaltyMissed,
  ТА: WATER_POLO_EVENT_IDS.timeout,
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

/** System ids of the water polo event definitions that Match Studio has rules for. */
export const WATER_POLO_EVENT_IDS = {
  steal: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f51",
  shotOnGoal: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f54",
  save: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f55",
  fieldBlock: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f56",
  goal: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f57",
  exclusionEarned: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f60",
  sprintWon: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f62",
  penaltyEarned: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f63",
  turnover: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f64",
  badPass: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f65",
  offensiveFoul: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f69",
  shotBlocked: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f71",
  goalConceded: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f72",
  exclusion: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f73",
  ballUnder: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f77",
  sprintLost: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f78",
  penaltyCommitted: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f79",
  redCard: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f80",
  ownGoal: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f82",
  timeout: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f85",
  penaltyMissed: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f86",
} as const;

const GOAL_ROLE_EVENT_IDS: ReadonlySet<string> = new Set([
  WATER_POLO_EVENT_IDS.goal,
  WATER_POLO_EVENT_IDS.goalConceded,
  WATER_POLO_EVENT_IDS.ownGoal,
]);

const GOAL_CONCEDED_LABEL = "Goal Conceded";

/**
 * Name of an event for the reviewer. TTA calls a conceded goal `Goal` as well, so nobody could
 * tell it from the goal of the other team in a list.
 */
export const getEventLabel = (
  eventDefinitionId: string,
  name: string,
): string =>
  eventDefinitionId === WATER_POLO_EVENT_IDS.goalConceded
    ? GOAL_CONCEDED_LABEL
    : name;

/** Tells whether an event is a goal itself, so that it cannot be what led to one. */
export const isGoalRole = (eventDefinitionId: string): boolean =>
  GOAL_ROLE_EVENT_IDS.has(eventDefinitionId);

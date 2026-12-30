import type {
  StudioEventDefinition,
  StudioEventDefinitionPair,
} from "../../types/studioEngineTypes";

/**
 * The water polo catalog as the database of TTA is seeded with it
 * (`TTA.DataAccess/SQLScripts/03-Infrastructure-and-Seed.sql`). Only tests may know it: production
 * code reads everything from the match snapshot.
 */

/** What the ids of the system events and positions of water polo have in common. */
export const WATER_POLO_ID_PREFIX = "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f";

const createSystemId = <Suffix extends string>(suffix: Suffix) =>
  `${WATER_POLO_ID_PREFIX}${suffix}` as const;

export const WATER_POLO_EVENT_IDS = {
  steal: createSystemId("51"),
  keyPass: createSystemId("52"),
  shotOnGoal: createSystemId("54"),
  save: createSystemId("55"),
  fieldBlock: createSystemId("56"),
  goal: createSystemId("57"),
  assist: createSystemId("58"),
  exclusionEarned: createSystemId("60"),
  sprintWon: createSystemId("62"),
  penaltyEarned: createSystemId("63"),
  turnover: createSystemId("64"),
  badPass: createSystemId("65"),
  playerBeaten: createSystemId("68"),
  offensiveFoul: createSystemId("69"),
  missedShot: createSystemId("70"),
  shotBlocked: createSystemId("71"),
  goalConceded: createSystemId("72"),
  exclusion: createSystemId("73"),
  ballUnder: createSystemId("77"),
  sprintLost: createSystemId("78"),
  penaltyCommitted: createSystemId("79"),
  redCard: createSystemId("80"),
  goalkeeperError: createSystemId("81"),
  ownGoal: createSystemId("82"),
  timeout: createSystemId("85"),
  penaltyMissed: createSystemId("86"),
  weakShotOnGoal: createSystemId("87"),
} as const;

const IDS = WATER_POLO_EVENT_IDS;

const createDefinition = (
  id: string,
  name: string,
  shortName: string,
  changes: Partial<StudioEventDefinition>,
): StudioEventDefinition => ({
  id,
  name,
  shortName,
  isPositive: false,
  isShot: false,
  score: 0,
  foulImpact: 0,
  penaltyDurationSeconds: null,
  isTeamEvent: false,
  possessionChange: "None",
  isOwnGoal: false,
  ...changes,
});

const POSITIVE = { isPositive: true } as const;
const SHOT = { isShot: true } as const;
const LOST = { possessionChange: "Lost" } as const;
const GAINED = { ...POSITIVE, possessionChange: "Gained" } as const;

export const WATER_POLO_DEFINITIONS: readonly StudioEventDefinition[] = [
  createDefinition(IDS.goal, "Goal", "G", { ...POSITIVE, ...SHOT, score: 1 }),
  createDefinition(IDS.shotOnGoal, "Shot on Goal", "SOG", {
    ...POSITIVE,
    ...SHOT,
  }),
  createDefinition(IDS.steal, "Steal", "ST", GAINED),
  createDefinition(IDS.assist, "Assist", "A", POSITIVE),
  createDefinition(IDS.exclusionEarned, "Exclusion Earned", "EE", POSITIVE),
  createDefinition(IDS.keyPass, "Key Pass", "SP", POSITIVE),
  createDefinition(IDS.save, "Save", "ASV", { ...POSITIVE, ...SHOT }),
  createDefinition(IDS.fieldBlock, "Field Block", "FB", POSITIVE),
  createDefinition(IDS.sprintWon, "Sprint Won", "SW", GAINED),
  createDefinition(IDS.penaltyEarned, "Penalty Earned", "PE", POSITIVE),
  createDefinition(IDS.timeout, "Timeout", "TA", {
    ...POSITIVE,
    isTeamEvent: true,
  }),
  // TTA has the same name for both sides of a goal.
  createDefinition(IDS.goalConceded, "Goal", "GC", { ...SHOT, score: 1 }),
  createDefinition(IDS.missedShot, "Missed Shot", "MS", SHOT),
  createDefinition(IDS.turnover, "Turnover", "TO", LOST),
  createDefinition(IDS.exclusion, "Exclusion", "E", {
    foulImpact: 1,
    penaltyDurationSeconds: 18,
  }),
  createDefinition(IDS.badPass, "Bad Pass", "BP", LOST),
  createDefinition(IDS.playerBeaten, "Player Beaten", "PB", {}),
  createDefinition(IDS.offensiveFoul, "Offensive Foul", "OF", LOST),
  createDefinition(IDS.shotBlocked, "Shot Blocked", "SB", {}),
  createDefinition(IDS.goalkeeperError, "Goalkeeper Error", "GKE", {}),
  createDefinition(IDS.ballUnder, "Ball Under", "BU", LOST),
  createDefinition(IDS.sprintLost, "Sprint Lost", "SL", LOST),
  createDefinition(IDS.penaltyCommitted, "Penalty Committed", "PC", {
    foulImpact: 1,
  }),
  createDefinition(IDS.redCard, "Red Card", "RC", { foulImpact: 2 }),
  createDefinition(IDS.ownGoal, "Own Goal", "OG", {
    ...SHOT,
    score: 1,
    isOwnGoal: true,
  }),
  createDefinition(IDS.penaltyMissed, "Penalty Missed", "PM", SHOT),
  createDefinition(IDS.weakShotOnGoal, "Weak Shot on Goal", "WSG", SHOT),
];

const createPair = (
  firstEventDefinitionId: string,
  secondEventDefinitionId: string,
  syncFieldMirrored: boolean,
  syncShotLocation: boolean,
  inferByProximity: boolean,
): StudioEventDefinitionPair => ({
  firstEventDefinitionId,
  secondEventDefinitionId,
  syncFieldMirrored,
  syncShotLocation,
  inferByProximity,
});

/** The lower id comes first, whichever team has acted. */
export const WATER_POLO_PAIRS: readonly StudioEventDefinitionPair[] = [
  createPair(IDS.goal, IDS.goalConceded, true, true, false),
  createPair(IDS.shotOnGoal, IDS.save, true, true, false),
  createPair(IDS.save, IDS.weakShotOnGoal, true, true, false),
  createPair(IDS.save, IDS.penaltyMissed, true, true, false),
  createPair(IDS.penaltyEarned, IDS.penaltyCommitted, true, false, false),
  createPair(IDS.exclusionEarned, IDS.exclusion, true, false, false),
  createPair(IDS.sprintWon, IDS.sprintLost, true, false, false),
  createPair(IDS.steal, IDS.turnover, true, false, true),
  createPair(IDS.fieldBlock, IDS.shotBlocked, false, false, false),
];

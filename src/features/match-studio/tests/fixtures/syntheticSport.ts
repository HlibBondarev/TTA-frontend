import type {
  StudioDraftEvent,
  StudioEventDefinition,
  StudioEventDefinitionPair,
  StudioLineupPlayer,
  StudioSnapshot,
  TeamSide,
} from "../../types/studioEngineTypes";
import { createDraftEvent, createMatchSnapshot } from "./draftFixtures";

/**
 * "Courtball", a sport that does not exist. It has ids and names of its own, goals of two and three
 * points, two lengths of a suspension and no goalkeeper, so a rule that works for it cannot depend
 * on water polo.
 */

const createSportId = (number: number): string =>
  `c0a1e5ce-0000-4000-8000-${String(number).padStart(12, "0")}`;

export const COURTBALL_IDS = {
  basket: createSportId(1),
  basketAgainst: createSportId(2),
  longBasket: createSportId(3),
  longBasketAgainst: createSportId(4),
  ownBasket: createSportId(5),
  interception: createSportId(6),
  lostBall: createSportId(7),
  badThrow: createSportId(8),
  rebound: createSportId(9),
  jumpWon: createSportId(10),
  jumpLost: createSportId(11),
  suspension: createSportId(12),
  shortSuspension: createSportId(13),
  bodyFoul: createSportId(14),
  ejection: createSportId(15),
  teamBreak: createSportId(16),
  pass: createSportId(17),
} as const;

const IDS = COURTBALL_IDS;

const createDefinition = (
  id: string,
  name: string,
  changes: Partial<StudioEventDefinition>,
): StudioEventDefinition => ({
  id,
  name,
  shortName: name.slice(0, 3).toUpperCase(),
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

/** Possession changes are given by name and by number, as both are valid. */
export const COURTBALL_DEFINITIONS: readonly StudioEventDefinition[] = [
  createDefinition(IDS.basket, "Basket", { ...POSITIVE, ...SHOT, score: 2 }),
  createDefinition(IDS.basketAgainst, "Basket", { ...SHOT, score: 2 }),
  createDefinition(IDS.longBasket, "Long Basket", {
    ...POSITIVE,
    ...SHOT,
    score: 3,
  }),
  // Nothing else has this name, so it needs no addition.
  createDefinition(IDS.longBasketAgainst, "Long Basket Against", {
    ...SHOT,
    score: 3,
  }),
  createDefinition(IDS.ownBasket, "Own Basket", {
    ...SHOT,
    score: 2,
    isOwnGoal: true,
  }),
  createDefinition(IDS.interception, "Interception", {
    ...POSITIVE,
    possessionChange: "Gained",
  }),
  createDefinition(IDS.lostBall, "Lost Ball", { possessionChange: "Lost" }),
  createDefinition(IDS.badThrow, "Bad Throw", { possessionChange: 2 }),
  createDefinition(IDS.rebound, "Rebound", {
    ...POSITIVE,
    possessionChange: 1,
  }),
  createDefinition(IDS.jumpWon, "Jump Won", POSITIVE),
  createDefinition(IDS.jumpLost, "Jump Lost", { possessionChange: 0 }),
  createDefinition(IDS.suspension, "Suspension", {
    foulImpact: 1,
    penaltyDurationSeconds: 120,
  }),
  createDefinition(IDS.shortSuspension, "Short Suspension", {
    penaltyDurationSeconds: 60,
  }),
  createDefinition(IDS.bodyFoul, "Body Foul", { foulImpact: 1 }),
  createDefinition(IDS.ejection, "Ejection", {
    foulImpact: 2,
    penaltyDurationSeconds: 300,
  }),
  createDefinition(IDS.teamBreak, "Team Break", {
    ...POSITIVE,
    isTeamEvent: true,
  }),
  createDefinition(IDS.pass, "Pass", POSITIVE),
];

const createPair = (
  firstEventDefinitionId: string,
  secondEventDefinitionId: string,
  rules: Partial<StudioEventDefinitionPair>,
): StudioEventDefinitionPair => ({
  firstEventDefinitionId,
  secondEventDefinitionId,
  syncFieldMirrored: false,
  syncShotLocation: false,
  inferByProximity: false,
  ...rules,
});

const INFERRED = { syncFieldMirrored: true, inferByProximity: true } as const;

/** An interception and a rebound may each end more than one kind of loss. */
export const COURTBALL_PAIRS: readonly StudioEventDefinitionPair[] = [
  createPair(IDS.basket, IDS.basketAgainst, {
    syncFieldMirrored: true,
    syncShotLocation: true,
  }),
  createPair(IDS.longBasket, IDS.longBasketAgainst, { syncShotLocation: true }),
  createPair(IDS.interception, IDS.lostBall, INFERRED),
  createPair(IDS.interception, IDS.badThrow, INFERRED),
  createPair(IDS.lostBall, IDS.rebound, INFERRED),
  // They share no place, so there is no reason to guess that they belong together.
  createPair(IDS.jumpWon, IDS.jumpLost, { inferByProximity: true }),
];

/** A team without a goalkeeper. */
export const toFieldPlayers = (
  lineup: readonly StudioLineupPlayer[],
): StudioLineupPlayer[] =>
  lineup.map((player) => ({
    ...player,
    positionName: "Court Player",
    positionShortName: "CP",
    isGoalkeeper: false,
  }));

export const createCourtballSnapshot = (
  changes: Partial<StudioSnapshot> = {},
): StudioSnapshot => {
  const { homeLineup, guestLineup } = createMatchSnapshot();
  return createMatchSnapshot({
    sport: { id: createSportId(100), name: "Courtball", shortName: "CB" },
    homeLineup: toFieldPlayers(homeLineup),
    guestLineup: toFieldPlayers(guestLineup),
    eventDefinitions: [...COURTBALL_DEFINITIONS],
    eventDefinitionPairs: [...COURTBALL_PAIRS],
    ...changes,
  });
};

/** The match as a project stores it that is older than these rules. */
export const createLegacyCourtballSnapshot = (
  changes: Partial<StudioSnapshot> = {},
): StudioSnapshot =>
  createCourtballSnapshot({
    ...changes,
    eventDefinitionPairs: undefined,
    eventDefinitions: COURTBALL_DEFINITIONS.map((definition) => ({
      ...definition,
      possessionChange: undefined,
      isOwnGoal: undefined,
    })),
  });

/** An event of the draft with everything that its definition decides. */
export const createCourtballEvent = (
  definitionId: string,
  teamSide: TeamSide,
  capNumber: number | null,
  videoTimeSec: number,
  changes: Partial<StudioDraftEvent> = {},
): StudioDraftEvent => {
  const definition = COURTBALL_DEFINITIONS.find(({ id }) => id === definitionId);
  if (!definition) throw new Error(`Courtball has no event ${definitionId}.`);
  const { name, isPositive, isShot, isTeamEvent } = definition;
  return createDraftEvent(definitionId, teamSide, capNumber, videoTimeSec, {
    id: `${name}-${teamSide}-${capNumber}-${videoTimeSec}`,
    eventName: name,
    isPositive,
    isShot,
    isTeamEvent,
    ...changes,
  });
};

/** One action as both teams see it, linked in both directions. */
export const createCourtballPair = (
  homeDefinitionId: string,
  guestDefinitionId: string,
  videoTimeSec: number,
): [home: StudioDraftEvent, guest: StudioDraftEvent] => {
  const home = createCourtballEvent(homeDefinitionId, "home", 4, videoTimeSec);
  const guest = createCourtballEvent(guestDefinitionId, "guest", 5, videoTimeSec);
  return [
    { ...home, mirroredEventId: guest.id },
    { ...guest, mirroredEventId: home.id },
  ];
};

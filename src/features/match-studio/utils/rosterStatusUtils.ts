import type {
  OffCameraSubstitutionReason,
  OffCameraSubstitutionWarning,
  StudioAnalysisDraft,
  StudioDraftEvent,
  StudioEventDefinition,
  StudioPresence,
  StudioSnapshot,
  TeamSide,
  VisualSubstitutionHint,
} from "../types/studioEngineTypes";
import { WATER_POLO_EVENT_IDS } from "./eventDefinitionIds";
import { ACTION_UNKNOWN } from "./protocolConstants";
import { appendToGroup } from "./protocolSheet";
import {
  getStoppagesByPeriod,
  parseTimestampUs,
  US_PER_SECOND,
  type Stoppage,
} from "./videoTimeUtils";

/**
 * Who can take part in the play at a moment of the match. The rules are those of the engine
 * (`active_roster.py` and `attribution.py`), so a badge or a warning shown here is what the next
 * re-attribution works with. What happened at a moment only counts for later moments.
 */

/** Play time of an exclusion when the match snapshot does not tell it. */
const DEFAULT_EXCLUSION_SEC = 18;
/** The engine marks protocol events that name nobody, and never warns about them. */
const PLAYER_UNRESOLVED = "PROTOCOL_PLAYER_UNRESOLVED";
const PLAY_TIME_DECIMALS = 3;

export type PlayerStatus =
  | { kind: "ACTIVE" | "ON_BENCH" }
  | {
      kind: "EXCLUDED";
      /** Play time until the player may return at the latest. */
      remainingSec: number;
    }
  | {
      kind: "DISQUALIFIED";
      /** Estimated when the recording does not show the foul, and negative before its start. */
      dqVideoTimeSec: number;
    };

/** When something happened. */
export interface MatchMoment {
  periodNumber: number;
  /** Microseconds from the start of the video; orders also what the recording does not show. */
  orderUs: number;
  videoTimeSec: number | null;
  /** Elapsed clean time of the period, if the protocol tells it. */
  cleanSec: number | null;
}

interface Exclusion {
  start: MatchMoment;
  durationSec: number;
}

/** What the events of a draft mean for the players, whoever is in the water. */
export interface MatchRecord {
  /** Stoppages of the periods whose start and end are known. */
  clocks: ReadonlyMap<number, readonly Stoppage[]>;
  exclusions: ReadonlyMap<string, readonly Exclusion[]>;
  disqualifications: ReadonlyMap<string, MatchMoment>;
  goals: Readonly<Record<TeamSide, readonly MatchMoment[]>>;
  ballWins: Readonly<Record<TeamSide, readonly MatchMoment[]>>;
}

/** Presences by player and period, and the team periods that have any. */
export interface PresenceIndex {
  byPlayer: ReadonlyMap<string, readonly StudioPresence[]>;
  recordedTeams: ReadonlySet<string>;
}

// ------------------------------------------------------------------ rules of the events

const OPPONENTS: Readonly<Record<TeamSide, TeamSide>> = {
  home: "guest",
  guest: "home",
};

type Beneficiary = "own" | "opponent";
type BeneficiaryTable = Readonly<Partial<Record<string, Beneficiary>>>;

const SCORING_TEAM: BeneficiaryTable = {
  [WATER_POLO_EVENT_IDS.goal]: "own",
  [WATER_POLO_EVENT_IDS.goalConceded]: "opponent",
  [WATER_POLO_EVENT_IDS.ownGoal]: "opponent",
};

/**
 * Team that wins the ball. A save, a block and a miss are left out on purpose: the attackers often
 * keep the ball with a corner throw or a rebound.
 */
const BALL_WINNING_TEAM: BeneficiaryTable = {
  [WATER_POLO_EVENT_IDS.steal]: "own",
  [WATER_POLO_EVENT_IDS.turnover]: "opponent",
  [WATER_POLO_EVENT_IDS.offensiveFoul]: "opponent",
  [WATER_POLO_EVENT_IDS.badPass]: "opponent",
  [WATER_POLO_EVENT_IDS.ballUnder]: "opponent",
};

const getBeneficiary = (
  table: BeneficiaryTable,
  { eventDefinitionId, teamSide }: StudioDraftEvent,
): TeamSide | null => {
  const beneficiary = table[eventDefinitionId];
  if (!beneficiary) return null;
  return beneficiary === "own" ? teamSide : OPPONENTS[teamSide];
};

type FoulImpact = StudioEventDefinition["foulImpact"];

/** The .NET backend sends the number of a foul impact, the engine its name. */
const PERSONAL_FOUL_IMPACTS: ReadonlySet<FoulImpact> = new Set([
  1,
  "PersonalFoul",
]);
const DISQUALIFYING_IMPACTS: ReadonlySet<FoulImpact> = new Set([
  2,
  3,
  "DisqualificationWithSub",
  "DisqualificationNoSub",
]);

/**
 * Returns how much play time an excluded player misses: the duration of the `Exclusion` in the
 * snapshot. A disqualifying event does not count, because its player never returns.
 */
export const getExclusionDurationSec = (
  definitions: readonly StudioEventDefinition[],
): number => {
  const durations = definitions
    .filter(
      ({ id, foulImpact }) =>
        id === WATER_POLO_EVENT_IDS.exclusion &&
        !DISQUALIFYING_IMPACTS.has(foulImpact),
    )
    .map((definition) => definition.penaltyDurationSeconds)
    .filter((duration) => duration !== null);
  return durations.length > 0 ? Math.max(...durations) : DEFAULT_EXCLUSION_SEC;
};

// ------------------------------------------------------------------ record of a draft

/** Moment of the review video itself, for example the one that the player shows. */
export const createVideoMoment = (
  periodNumber: number,
  videoTimeSec: number,
): MatchMoment => ({
  periodNumber,
  orderUs: Math.round(videoTimeSec * US_PER_SECOND),
  videoTimeSec,
  cleanSec: null,
});

/**
 * Moment of an event, which is also known if the recording does not show it.
 *
 * @param videoStartUs - Start of the video in microseconds since the epoch.
 */
export const getEventMoment = (
  event: StudioDraftEvent,
  videoStartUs: number,
): MatchMoment => ({
  periodNumber: event.periodNumber,
  orderUs: parseTimestampUs(event.eventTimestamp) - videoStartUs,
  videoTimeSec: event.videoTimeSec,
  cleanSec: event.normalizedMatchTimeSec,
});

/** Like the engine, trusts only the clock of a period with a start and an end. */
const getClocks = ({
  timeAnchors,
}: StudioAnalysisDraft): MatchRecord["clocks"] => {
  const stoppages = getStoppagesByPeriod(timeAnchors);
  const periodsWith = (type: "PeriodStart" | "PeriodEnd") =>
    new Set(
      timeAnchors
        .filter((anchor) => anchor.type === type)
        .map((anchor) => anchor.periodNumber),
    );
  const ended = periodsWith("PeriodEnd");
  return new Map(
    [...periodsWith("PeriodStart")]
      .filter((period) => ended.has(period))
      .map((period) => [period, stoppages.get(period) ?? []]),
  );
};

/** Counts the fouls of the players in match order. */
class FoulBook {
  readonly exclusions = new Map<string, Exclusion[]>();
  readonly disqualifications = new Map<string, MatchMoment>();
  private readonly personalFouls = new Map<string, number>();
  private readonly definitions: ReadonlyMap<string, StudioEventDefinition>;
  private readonly exclusionSec: number;
  private readonly maxPersonalFouls: number | null;

  constructor({ eventDefinitions, sportConfiguration }: StudioSnapshot) {
    this.definitions = new Map(eventDefinitions.map((item) => [item.id, item]));
    this.exclusionSec = getExclusionDurationSec(eventDefinitions);
    this.maxPersonalFouls = sportConfiguration.maxPersonalFouls;
  }

  record(lineupId: string, definitionId: string, moment: MatchMoment): void {
    const definition = this.definitions.get(definitionId);
    if (definitionId === WATER_POLO_EVENT_IDS.exclusion) {
      appendToGroup(this.exclusions, lineupId, {
        start: moment,
        durationSec: definition?.penaltyDurationSeconds ?? this.exclusionSec,
      });
    }
    const impact = definition?.foulImpact ?? 0;
    if (
      definitionId === WATER_POLO_EVENT_IDS.redCard ||
      DISQUALIFYING_IMPACTS.has(impact)
    ) {
      this.disqualify(lineupId, moment);
    } else if (PERSONAL_FOUL_IMPACTS.has(impact)) {
      this.addPersonalFoul(lineupId, moment);
    }
  }

  private addPersonalFoul(lineupId: string, moment: MatchMoment): void {
    const count = (this.personalFouls.get(lineupId) ?? 0) + 1;
    this.personalFouls.set(lineupId, count);
    if (this.maxPersonalFouls !== null && count >= this.maxPersonalFouls) {
      this.disqualify(lineupId, moment);
    }
  }

  private disqualify(lineupId: string, moment: MatchMoment): void {
    if (!this.disqualifications.has(lineupId)) {
      this.disqualifications.set(lineupId, moment);
    }
  }
}

/** Reads the fouls, goals and changes of possession from the events of a draft. */
export const createMatchRecord = (
  snapshot: StudioSnapshot,
  draft: StudioAnalysisDraft,
): MatchRecord => {
  const videoStartUs = parseTimestampUs(draft.videoMetadata.videoStartUtc);
  const fouls = new FoulBook(snapshot);
  const goals: Record<TeamSide, MatchMoment[]> = { home: [], guest: [] };
  const ballWins: Record<TeamSide, MatchMoment[]> = { home: [], guest: [] };
  const entries = draft.events
    .map((event) => ({ event, moment: getEventMoment(event, videoStartUs) }))
    .toSorted((a, b) => a.moment.orderUs - b.moment.orderUs);

  for (const { event, moment } of entries) {
    const scorer = getBeneficiary(SCORING_TEAM, event);
    if (scorer) goals[scorer].push(moment);
    const ballWinner = getBeneficiary(BALL_WINNING_TEAM, event);
    if (ballWinner) ballWins[ballWinner].push(moment);
    if (event.matchLineupId !== null && !event.isTeamEvent) {
      fouls.record(event.matchLineupId, event.eventDefinitionId, moment);
    }
  }
  return {
    clocks: getClocks(draft),
    exclusions: fouls.exclusions,
    disqualifications: fouls.disqualifications,
    goals,
    ballWins,
  };
};

const getPeriodKey = (owner: string, periodNumber: number): string =>
  `${owner}:${periodNumber}`;

/** Groups the presences of the players of a match; those of anybody else do not count. */
export const indexPresences = (
  presences: readonly StudioPresence[],
  { homeLineup, guestLineup }: StudioSnapshot,
): PresenceIndex => {
  const sides = new Map<string, TeamSide>([
    ...homeLineup.map(({ id }) => [id, "home"] as const),
    ...guestLineup.map(({ id }) => [id, "guest"] as const),
  ]);
  const byPlayer = new Map<string, StudioPresence[]>();
  const recordedTeams = new Set<string>();
  for (const presence of presences) {
    const { matchLineupId, periodNumber } = presence;
    const side = sides.get(matchLineupId);
    if (!side) continue;
    appendToGroup(
      byPlayer,
      getPeriodKey(matchLineupId, periodNumber),
      presence,
    );
    recordedTeams.add(getPeriodKey(side, periodNumber));
  }
  return { byPlayer, recordedTeams };
};

/** Tells whether the players in the water were entered for a team and a period. */
export const hasPresences = (
  { recordedTeams }: PresenceIndex,
  side: TeamSide,
  periodNumber: number,
): boolean => recordedTeams.has(getPeriodKey(side, periodNumber));

// ------------------------------------------------------------------ status of a player

/** Time between two moments of the video without the stoppages. */
const getPlayTime = (
  stoppages: readonly Stoppage[],
  fromSec: number,
  toSec: number,
): number => {
  const stoppedSec = stoppages
    .map(({ startSec, endSec }) =>
      Math.max(0, Math.min(endSec, toSec) - Math.max(startSec, fromSec)),
    )
    .reduce((total, overlapSec) => total + overlapSec, 0);
  return Number(
    Math.max(0, toSec - fromSec - stoppedSec).toFixed(PLAY_TIME_DECIMALS),
  );
};

/** Play time between two moments of a period; `null` if it is not known. */
const getServedSec = (
  { clocks }: MatchRecord,
  start: MatchMoment,
  moment: MatchMoment,
): number | null => {
  if (start.cleanSec !== null && moment.cleanSec !== null) {
    return moment.cleanSec - start.cleanSec;
  }
  const stoppages = clocks.get(start.periodNumber);
  if (
    !stoppages ||
    start.videoTimeSec === null ||
    moment.videoTimeSec === null
  ) {
    return null;
  }
  return getPlayTime(stoppages, start.videoTimeSec, moment.videoTimeSec);
};

/**
 * Tells whether a team got its excluded player back early: after a goal of the opponent, or as
 * soon as it won the ball. A change of possession at the very moment of the exclusion belongs to
 * the play that led to it.
 */
const isReleased = (
  { goals, ballWins }: MatchRecord,
  side: TeamSide,
  start: MatchMoment,
  moment: MatchMoment,
): boolean =>
  goals[OPPONENTS[side]].some(
    ({ orderUs }) => start.orderUs <= orderUs && orderUs < moment.orderUs,
  ) ||
  ballWins[side].some(
    ({ orderUs, periodNumber }) =>
      periodNumber === start.periodNumber &&
      start.orderUs < orderUs &&
      orderUs < moment.orderUs,
  );

/** Play time that is left of an exclusion; 0 when the player may be in the water. */
const getRemainingSec = (
  record: MatchRecord,
  side: TeamSide,
  { start, durationSec }: Exclusion,
  moment: MatchMoment,
): number => {
  const isServing =
    start.periodNumber === moment.periodNumber &&
    start.orderUs < moment.orderUs &&
    !isReleased(record, side, start, moment);
  const servedSec = isServing ? getServedSec(record, start, moment) : null;
  return servedSec === null ? 0 : Math.max(0, durationSec - servedSec);
};

/** Presences cover both of their ends, so two players share the moment of their substitution. */
const isOnBench = (
  index: PresenceIndex,
  side: TeamSide,
  lineupId: string,
  { periodNumber, videoTimeSec }: MatchMoment,
): boolean => {
  if (videoTimeSec === null || !hasPresences(index, side, periodNumber)) {
    return false;
  }
  const presences =
    index.byPlayer.get(getPeriodKey(lineupId, periodNumber)) ?? [];
  return !presences.some(
    ({ timeInVideoSec, timeOutVideoSec }) =>
      timeInVideoSec <= videoTimeSec && videoTimeSec <= timeOutVideoSec,
  );
};

/** Tells whether a player can take part in the play at a moment, and why not. */
export const getPlayerStatus = (
  record: MatchRecord,
  presences: PresenceIndex,
  side: TeamSide,
  lineupId: string,
  moment: MatchMoment,
): PlayerStatus => {
  const disqualification = record.disqualifications.get(lineupId);
  if (disqualification && disqualification.orderUs < moment.orderUs) {
    const { videoTimeSec, orderUs } = disqualification;
    return {
      kind: "DISQUALIFIED",
      dqVideoTimeSec: videoTimeSec ?? orderUs / US_PER_SECOND,
    };
  }
  const remainingSec = Math.max(
    0,
    ...(record.exclusions.get(lineupId) ?? []).map((exclusion) =>
      getRemainingSec(record, side, exclusion, moment),
    ),
  );
  if (remainingSec > 0) return { kind: "EXCLUDED", remainingSec };
  return isOnBench(presences, side, lineupId, moment)
    ? { kind: "ON_BENCH" }
    : { kind: "ACTIVE" };
};

// ------------------------------------------------------------------ missed substitutions

const REASON_TEXTS: Readonly<Record<OffCameraSubstitutionReason, string>> = {
  ON_BENCH: "is on the bench by the entered presences",
  EXCLUDED: "is still excluded",
  DISQUALIFIED: "has already been disqualified",
};

/** Warns about an event of the protocol whose player cannot have been in the water. */
const checkProtocolEvent = (
  event: StudioDraftEvent,
  capNumbers: ReadonlyMap<string, number>,
  getStatus: (lineupId: string) => PlayerStatus,
): OffCameraSubstitutionWarning | null => {
  const { matchLineupId, videoTimeSec, teamSide } = event;
  if (
    event.source !== "protocol" ||
    event.isTeamEvent ||
    videoTimeSec === null ||
    matchLineupId === null ||
    event.reviewReasons.includes(PLAYER_UNRESOLVED)
  ) {
    return null;
  }
  const { kind } = getStatus(matchLineupId);
  if (kind === "ACTIVE") return null;
  const capNumber =
    capNumbers.get(matchLineupId) ?? event.resolvedCapNumber ?? 0;
  return {
    eventId: event.id,
    teamSide,
    matchLineupId,
    capNumber,
    periodNumber: event.periodNumber,
    videoTimeSec,
    actionCode: event.actionCode ?? ACTION_UNKNOWN,
    reason: kind,
    message: `The protocol records '${event.eventName}' of cap ${capNumber} (${teamSide}) at ${videoTimeSec.toFixed(1)}s, but the player ${REASON_TEXTS[kind]}. The camera may have missed a substitution.`,
  };
};

/** Warnings for the periods with entered presences, as the engine would give them now. */
export const findSubstitutionWarnings = (
  snapshot: StudioSnapshot,
  draft: StudioAnalysisDraft,
  record: MatchRecord,
  presences: PresenceIndex,
): OffCameraSubstitutionWarning[] => {
  const videoStartUs = parseTimestampUs(draft.videoMetadata.videoStartUtc);
  const capNumbers = new Map(
    [...snapshot.homeLineup, ...snapshot.guestLineup].map((player) => [
      player.id,
      player.number,
    ]),
  );
  return draft.events
    .filter(({ teamSide, periodNumber }) =>
      hasPresences(presences, teamSide, periodNumber),
    )
    .map((event) =>
      checkProtocolEvent(event, capNumbers, (lineupId) =>
        getPlayerStatus(
          record,
          presences,
          event.teamSide,
          lineupId,
          getEventMoment(event, videoStartUs),
        ),
      ),
    )
    .filter((warning) => warning !== null);
};

/**
 * All current warnings in the order of the video. The last ones of the engine only count where no
 * presences are entered; there nobody can be on the bench, so older warnings of that kind are gone.
 */
export const mergeSubstitutionWarnings = (
  current: readonly OffCameraSubstitutionWarning[],
  { offCameraSubstitutionWarnings }: StudioAnalysisDraft,
  presences: PresenceIndex,
): OffCameraSubstitutionWarning[] =>
  [
    ...current,
    ...offCameraSubstitutionWarnings.filter(
      ({ teamSide, periodNumber, reason }) =>
        reason !== "ON_BENCH" &&
        !hasPresences(presences, teamSide, periodNumber),
    ),
  ].toSorted((a, b) => a.videoTimeSec - b.videoTimeSec);

/**
 * Hints of the video that still hold: the player is on the bench by the presences entered by now.
 * They are in the order of the video.
 */
export const findCurrentVisualHints = (
  hints: readonly VisualSubstitutionHint[],
  record: MatchRecord,
  presences: PresenceIndex,
): VisualSubstitutionHint[] =>
  hints
    .filter(
      ({ teamSide, matchLineupId, periodNumber, videoTimeSec }) =>
        getPlayerStatus(
          record,
          presences,
          teamSide,
          matchLineupId,
          createVideoMoment(periodNumber, videoTimeSec),
        ).kind === "ON_BENCH",
    )
    .toSorted((a, b) => a.videoTimeSec - b.videoTimeSec);

import type {
  CapColor,
  StudioAnalysisDraft,
  StudioProject,
  TeamSide,
} from "../types/studioEngineTypes";
import {
  getGoalkeeper,
  getSortedLineup,
  isGoalkeeper,
  TEAM_SIDES,
} from "./lineupUtils";
import {
  clampToRange,
  getCoveredRange,
  getLineupAt,
  getPeriodEndingLineup,
  type PresenceScope,
} from "./presenceTimelineUtils";
import type { ProjectModeChoice } from "./projectModeUtils";
import {
  createVideoMoment,
  getPlayerStatus,
  hasPresences,
  type MatchMoment,
  type MatchRecord,
  type PlayerStatus,
  type PresenceIndex,
} from "./rosterStatusUtils";
import type { PeriodBounds } from "./videoTimeUtils";

/** What the boards of the substitution step show at a moment of the review video. */

export interface RosterSource {
  project: StudioProject;
  draft: StudioAnalysisDraft;
  record: MatchRecord;
  presenceIndex: PresenceIndex;
}

/** Player of a lineup at a moment of the match. */
export interface RosterPlayer {
  lineupId: string;
  capNumber: number;
  firstName: string;
  lastName: string;
  isGoalkeeper: boolean;
  status: PlayerStatus;
}

export interface BoardPlayer extends RosterPlayer {
  isInWater: boolean;
}

export interface TeamBoard {
  side: TeamSide;
  teamName: string;
  capColor: CapColor;
  scope: PresenceScope;
  /** Moment that is shown; without a lineup, the start of the period. */
  timeSec: number;
  /** Whether the players in the water were entered for the period. */
  hasLineup: boolean;
  /** All players of the team by cap number. */
  players: BoardPlayer[];
  /** Players in the water who can take part in the play. */
  activeCount: number;
  activeLimit: number;
}

/** Lineups that a period can start with. */
export interface StarterSuggestion {
  /** The goalkeeper chosen for the period, if there is one. */
  initialIds: string[];
  /** The recorded period before this one. */
  previousPeriodNumber: number | null;
  /** Players who ended the previous period; empty if none were entered. */
  previousIds: string[];
}

/** Teams whose players are entered. */
export const getBoardSides = ({
  mode,
  singleTeamSide,
}: ProjectModeChoice): readonly TeamSide[] =>
  mode === "single_team" && singleTeamSide ? [singleTeamSide] : TEAM_SIDES;

const isAbleToPlay = ({ kind }: PlayerStatus): boolean =>
  kind !== "EXCLUDED" && kind !== "DISQUALIFIED";

/** All players of a team by cap number, and whether they can take part in the play. */
export const getRosterAt = (
  { project, record, presenceIndex }: Omit<RosterSource, "draft">,
  side: TeamSide,
  moment: MatchMoment,
): RosterPlayer[] => {
  const { studioSnapshot, goalkeepersByPeriod } = project;
  const goalkeeperId = getGoalkeeper(
    goalkeepersByPeriod,
    moment.periodNumber,
    side,
  );
  return getSortedLineup(studioSnapshot, side).map((player) => ({
    lineupId: player.id,
    capNumber: player.number,
    firstName: player.firstName,
    lastName: player.lastName,
    isGoalkeeper: isGoalkeeper(player) || player.id === goalkeeperId,
    status: getPlayerStatus(record, presenceIndex, side, player.id, moment),
  }));
};

/** Cap color of a team in the match. */
export const getCapColor = (
  { capColors }: Pick<StudioAnalysisDraft, "capColors">,
  side: TeamSide,
): CapColor =>
  side === "home" ? capColors.homeCapColor : capColors.guestCapColor;

export const createTeamBoard = (
  source: RosterSource,
  side: TeamSide,
  period: PeriodBounds,
  currentSec: number,
): TeamBoard => {
  const { project, draft, presenceIndex } = source;
  const { studioSnapshot: snapshot, presences } = project;
  const { periodNumber } = period;
  const lineup = getSortedLineup(snapshot, side);
  const scope: PresenceScope = {
    presences,
    lineupIds: new Set(lineup.map((player) => player.id)),
    period,
    videoStartUtc: draft.videoMetadata.videoStartUtc,
  };
  const hasLineup = hasPresences(presenceIndex, side, periodNumber);
  const timeSec = hasLineup
    ? clampToRange(getCoveredRange(scope), currentSec)
    : period.startSec;
  const inWater = new Set(getLineupAt(scope, timeSec));
  const players = getRosterAt(
    source,
    side,
    createVideoMoment(periodNumber, timeSec),
  ).map((player) => ({ ...player, isInWater: inWater.has(player.lineupId) }));
  return {
    side,
    teamName: snapshot.teams[side].name,
    capColor: getCapColor(draft, side),
    scope,
    timeSec,
    hasLineup,
    players,
    activeCount: players.filter(
      ({ isInWater, status }) => isInWater && isAbleToPlay(status),
    ).length,
    activeLimit: snapshot.sportConfiguration.activePlayersLimit,
  };
};

/**
 * Suggests the starting lineup of a period that has none yet. Whoever is disqualified when the
 * period starts is left out.
 */
export const suggestStarters = (
  { goalkeepersByPeriod }: StudioProject,
  periods: readonly PeriodBounds[],
  { side, scope, players, activeLimit }: TeamBoard,
): StarterSuggestion => {
  const { periodNumber } = scope.period;
  const keeperIds = new Set(
    players
      .filter((player) => player.isGoalkeeper)
      .map((item) => item.lineupId),
  );
  const isDisqualified = (lineupId: string) =>
    players.some(
      (player) =>
        player.lineupId === lineupId && player.status.kind === "DISQUALIFIED",
    );
  const goalkeeperId = getGoalkeeper(goalkeepersByPeriod, periodNumber, side);
  const initialIds =
    goalkeeperId && !isDisqualified(goalkeeperId) ? [goalkeeperId] : [];

  const previous = periods.findLast(
    (period) => period.startSec < scope.period.startSec,
  );
  if (!previous) {
    return { initialIds, previousPeriodNumber: null, previousIds: [] };
  }
  const ending = getPeriodEndingLineup(
    { ...scope, period: previous },
    isDisqualified,
  );
  const previousKeeperId = getGoalkeeper(
    goalkeepersByPeriod,
    previous.periodNumber,
    side,
  );
  // The one chosen for that period may be a field player. If that one had left or nobody was chosen,
  // any goalkeeper counts.
  const isLastKeeper = (lineupId: string) =>
    previousKeeperId && ending.includes(previousKeeperId)
      ? lineupId === previousKeeperId
      : keeperIds.has(lineupId);
  // The goalkeeper of this period takes the place of the one who ended the previous period.
  const others = ending.filter(
    (lineupId) => !isLastKeeper(lineupId) && !initialIds.includes(lineupId),
  );
  const isReplaced =
    ending.length > 0 && initialIds.length > 0 && others.length < activeLimit;
  return {
    initialIds,
    previousPeriodNumber: previous.periodNumber,
    previousIds: isReplaced ? [...initialIds, ...others] : ending,
  };
};

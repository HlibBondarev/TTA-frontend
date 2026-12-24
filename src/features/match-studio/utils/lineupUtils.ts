import {
  formatPlayerName,
  sortPlayersByNumber,
} from "../../tournaments/utils/tournamentHelpers";
import type {
  StudioGoalkeepersByPeriod,
  StudioLineupPlayer,
  StudioPeriodGoalkeepers,
  StudioSnapshot,
  TeamSide,
} from "../types/studioEngineTypes";

/** System id of the water polo goalkeeper position. */
export const GOALKEEPER_POSITION_ID = "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f61";

export const TEAM_SIDES: readonly TeamSide[] = ["home", "guest"];

export const SIDE_LABELS: Readonly<Record<TeamSide, string>> = {
  home: "Home",
  guest: "Guest",
};

const GOALKEEPER_FIELD_BY_SIDE: Readonly<
  Record<TeamSide, keyof StudioPeriodGoalkeepers>
> = {
  home: "homeGoalkeeperLineupId",
  guest: "guestGoalkeeperLineupId",
};

const NO_GOALKEEPERS: StudioPeriodGoalkeepers = {
  homeGoalkeeperLineupId: null,
  guestGoalkeeperLineupId: null,
};

/** Lineup of one team by cap number. */
export const getSortedLineup = (
  snapshot: StudioSnapshot,
  side: TeamSide,
): StudioLineupPlayer[] =>
  sortPlayersByNumber(
    side === "home" ? snapshot.homeLineup : snapshot.guestLineup,
  );

export const formatLineupPlayer = (player: StudioLineupPlayer): string =>
  `#${player.number} ${formatPlayerName(player)}`;

export const isGoalkeeper = (player: StudioLineupPlayer): boolean =>
  player.positionId === GOALKEEPER_POSITION_ID;

/** Lineup entries of both teams by id. */
export const indexPlayers = (
  snapshot: StudioSnapshot,
): ReadonlyMap<string, StudioLineupPlayer> =>
  new Map(
    [...snapshot.homeLineup, ...snapshot.guestLineup].map((player) => [
      player.id,
      player,
    ]),
  );

export const getGoalkeeper = (
  goalkeepers: StudioGoalkeepersByPeriod,
  period: number,
  side: TeamSide,
): string | null =>
  goalkeepers[String(period)]?.[GOALKEEPER_FIELD_BY_SIDE[side]] ?? null;

export const setGoalkeeper = (
  goalkeepers: StudioGoalkeepersByPeriod,
  period: number,
  side: TeamSide,
  lineupId: string | null,
): StudioGoalkeepersByPeriod => ({
  ...goalkeepers,
  [String(period)]: {
    ...(goalkeepers[String(period)] ?? NO_GOALKEEPERS),
    [GOALKEEPER_FIELD_BY_SIDE[side]]: lineupId,
  },
});

/** Gives every period the goalkeepers of period 1. */
export const copyFirstPeriodGoalkeepers = (
  goalkeepers: StudioGoalkeepersByPeriod,
  periods: readonly number[],
): StudioGoalkeepersByPeriod => {
  const first = goalkeepers["1"] ?? NO_GOALKEEPERS;
  return {
    ...goalkeepers,
    ...Object.fromEntries(periods.map((period) => [String(period), first])),
  };
};

/** Suggested goalkeeper of a team: the lowest cap number with the goalkeeper position. */
export const suggestGoalkeeper = (
  snapshot: StudioSnapshot,
  side: TeamSide,
): StudioLineupPlayer | undefined =>
  getSortedLineup(snapshot, side).find((player) => isGoalkeeper(player));

/** Fills the empty goalkeeper selections with the suggestion of each team. */
export const applySuggestedGoalkeepers = (
  goalkeepers: StudioGoalkeepersByPeriod,
  periods: readonly number[],
  snapshot: StudioSnapshot,
): StudioGoalkeepersByPeriod => {
  let result = goalkeepers;
  for (const side of TEAM_SIDES) {
    const suggestion = suggestGoalkeeper(snapshot, side);
    if (!suggestion) continue;
    for (const period of periods) {
      if (getGoalkeeper(result, period, side) === null) {
        result = setGoalkeeper(result, period, side, suggestion.id);
      }
    }
  }
  return result;
};

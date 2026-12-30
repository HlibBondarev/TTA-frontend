import type {
  CandidateLineup,
  StudioDraftEvent,
  StudioProject,
  TeamSide,
} from "../types/studioEngineTypes";
import { getGoalkeeper } from "./lineupUtils";
import { getEventMoment } from "./rosterStatusUtils";
import {
  getRosterAt,
  type RosterPlayer,
  type RosterSource,
} from "./teamBoardUtils";
import { parseTimestampUs } from "./videoTimeUtils";

/** Who may have performed an event. */

export interface EventPlayer extends RosterPlayer {
  /** What the analysis has found out about the player, if it is one of its candidates. */
  candidate: CandidateLineup | null;
}

const isActive = ({ status }: RosterPlayer): boolean =>
  status.kind === "ACTIVE";

export const getActivePlayers = <T extends RosterPlayer>(
  players: readonly T[],
): T[] => players.filter((player) => isActive(player));

/** All players of the team of an event by cap number, as they were at its moment. */
export const getEventPlayers = (
  source: RosterSource,
  event: StudioDraftEvent,
): EventPlayer[] => {
  const videoStartUs = parseTimestampUs(source.draft.videoMetadata.videoStartUtc);
  const candidates = new Map(
    event.candidateLineupIds.map((candidate) => [
      candidate.matchLineupId,
      candidate,
    ]),
  );
  return getRosterAt(
    source,
    event.teamSide,
    getEventMoment(event, videoStartUs),
  ).map((player) => ({
    ...player,
    candidate: candidates.get(player.lineupId) ?? null,
  }));
};

/** The best candidate comes first, and whoever is none comes last. */
const compareCandidates = (a: EventPlayer, b: EventPlayer): number =>
  a.candidate && b.candidate
    ? b.candidate.score - a.candidate.score
    : Number(b.candidate !== null) - Number(a.candidate !== null);

/**
 * Players to choose from with one click: the candidates of the analysis first, then everybody else
 * who was in the water. The player who is named already is always among them.
 */
export const getQuickPicks = (
  players: readonly EventPlayer[],
  { matchLineupId }: Pick<StudioDraftEvent, "matchLineupId">,
): EventPlayer[] =>
  players
    .filter(
      (player) =>
        isActive(player) ||
        player.candidate !== null ||
        player.lineupId === matchLineupId,
    )
    .toSorted(compareCandidates);

/**
 * Tells whether somebody has to be named. The player of a team event only stands for the team, so
 * there is rarely a reason to change it.
 */
export const isPickNeeded = ({
  isTeamEvent,
  matchLineupId,
}: Pick<StudioDraftEvent, "isTeamEvent" | "matchLineupId">): boolean =>
  !isTeamEvent || matchLineupId === null;

/** The best candidate of the analysis, who can be accepted with one key. */
export const findTopCandidate = (
  players: readonly EventPlayer[],
  event: StudioDraftEvent,
): EventPlayer | undefined =>
  isPickNeeded(event)
    ? getQuickPicks(players, event).find(({ candidate }) => candidate !== null)
    : undefined;

/**
 * Player to whom TTA assigns an event of the whole team, chosen like in the engine: the goalkeeper
 * of the period, any goalkeeper, the captain or the lowest cap in the water. If nobody is known to
 * be there, a player from the bench stands for the team.
 */
export const findTeamRepresentative = (
  {
    goalkeepersByPeriod,
    homeCaptainLineupId,
    guestCaptainLineupId,
  }: StudioProject,
  side: TeamSide,
  periodNumber: number,
  players: readonly RosterPlayer[],
): RosterPlayer | undefined => {
  const active = getActivePlayers(players);
  const goalkeeperId = getGoalkeeper(goalkeepersByPeriod, periodNumber, side);
  const captainId =
    side === "home" ? homeCaptainLineupId : guestCaptainLineupId;
  return (
    active.find(({ lineupId }) => lineupId === goalkeeperId) ??
    active.find((player) => player.isGoalkeeper) ??
    active.find(({ lineupId }) => lineupId === captainId) ??
    active[0] ??
    players.find(({ status }) => status.kind === "ON_BENCH")
  );
};

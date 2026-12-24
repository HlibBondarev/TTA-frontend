import type { StudioPresence } from "../types/studioEngineTypes";
import {
  formatVideoTime,
  roundToMs,
  toVideoTimestamp,
  type PeriodBounds,
} from "./videoTimeUtils";

/**
 * Who is in the water: the presences of the players and every way to change them.
 *
 * A presence is a closed interval of the review video. The intervals of one player never touch or
 * overlap and last at least `MIN_PRESENCE_SEC`, as the engine requires. A swap is stored as two
 * presences that share one moment, an `Out` and an `In` as two different moments.
 */

/** Far above the rounding of a timestamp, so that no presence can become empty. */
export const MIN_PRESENCE_SEC = 0.1;
/**
 * A new analysis may place the borders of a period slightly differently. Presences that reach over
 * a border by no more than this still belong to the period.
 */
const BORDER_TOLERANCE_SEC = 15;
const MANUAL_SOURCE = "manual_studio";
const TENTHS_PER_SECOND = 10;

/** One team in one period, whose presences are shown or changed. */
export interface PresenceScope {
  /** All presences of the project. */
  presences: readonly StudioPresence[];
  /** Players of the team. */
  lineupIds: ReadonlySet<string>;
  period: PeriodBounds;
  videoStartUtc: string;
}

/** All presences of the project after a change, or why the change is not possible. */
export type PresenceChange =
  { presences: StudioPresence[] } | { error: string };

/** One line of the substitution log: a swap, or only an `Out` or an `In`. */
export interface SubstitutionEntry {
  id: string;
  timeSec: number;
  /** Presence that ends here. */
  outgoing: StudioPresence | null;
  /** Presence that starts here. */
  incoming: StudioPresence | null;
}

interface TimeRange {
  startSec: number;
  endSec: number;
}

// ------------------------------------------------------------------ reading

const isInScope = (
  { lineupIds, period }: PresenceScope,
  { matchLineupId, periodNumber }: StudioPresence,
): boolean =>
  periodNumber === period.periodNumber && lineupIds.has(matchLineupId);

/** Presences of the team in the period. */
export const getTeamPresences = (scope: PresenceScope): StudioPresence[] =>
  scope.presences.filter((presence) => isInScope(scope, presence));

/**
 * Part of the video that the presences of the team can cover: the period, and a little more if they
 * reach over its borders. It is never shorter, as the last player may leave before the period ends.
 */
export const getCoveredRange = (scope: PresenceScope): TimeRange => {
  const { startSec, endSec } = scope.period;
  const team = getTeamPresences(scope);
  const firstSec = Math.min(
    startSec,
    ...team.map((presence) => presence.timeInVideoSec),
  );
  const lastSec = Math.max(
    endSec,
    ...team.map((presence) => presence.timeOutVideoSec),
  );
  return {
    startSec: startSec - firstSec <= BORDER_TOLERANCE_SEC ? firstSec : startSec,
    endSec: lastSec - endSec <= BORDER_TOLERANCE_SEC ? lastSec : endSec,
  };
};

/** Moment of the period that the boards show, also before its start and during the break. */
export const clampToRange = (
  { startSec, endSec }: TimeRange,
  timeSec: number,
): number => Math.min(Math.max(timeSec, startSec), endSec);

/** Whoever leaves at this moment is already out, except when the period ends. */
const isShownAt = (
  { timeInVideoSec, timeOutVideoSec }: StudioPresence,
  timeSec: number,
  { endSec }: TimeRange,
): boolean =>
  timeInVideoSec <= timeSec &&
  (timeSec < timeOutVideoSec ||
    (timeSec === endSec && timeOutVideoSec === endSec));

const findPresenceAt = (
  scope: PresenceScope,
  lineupId: string,
  timeSec: number,
): StudioPresence | undefined => {
  const range = getCoveredRange(scope);
  return getTeamPresences(scope).find(
    (presence) =>
      presence.matchLineupId === lineupId &&
      isShownAt(presence, timeSec, range),
  );
};

/** Players of the team who are in the water at a moment. */
export const getLineupAt = (
  scope: PresenceScope,
  timeSec: number,
): string[] => {
  const range = getCoveredRange(scope);
  const shownSec = clampToRange(range, timeSec);
  return getTeamPresences(scope)
    .filter((presence) => isShownAt(presence, shownSec, range))
    .map((presence) => presence.matchLineupId);
};

/** Players who are in the water when the period ends, without those who may not play any more. */
export const getPeriodEndingLineup = (
  scope: PresenceScope,
  isDisqualified: (lineupId: string) => boolean,
): string[] =>
  getLineupAt(scope, getCoveredRange(scope).endSec).filter(
    (lineupId) => !isDisqualified(lineupId),
  );

/** Substitutions of the team within the period, in time order. */
export const getSubstitutionLog = (
  scope: PresenceScope,
): SubstitutionEntry[] => {
  const { startSec, endSec } = getCoveredRange(scope);
  const team = getTeamPresences(scope);
  const outs = team.filter((presence) => presence.timeOutVideoSec < endSec);
  const ins = team.filter((presence) => presence.timeInVideoSec > startSec);
  const times = new Set([
    ...outs.map((presence) => presence.timeOutVideoSec),
    ...ins.map((presence) => presence.timeInVideoSec),
  ]);
  return [...times]
    .toSorted((a, b) => a - b)
    .flatMap((timeSec) => {
      // Several swaps at one moment are paired in the order in which they were entered.
      const outgoing = outs.filter((item) => item.timeOutVideoSec === timeSec);
      const incoming = ins.filter((item) => item.timeInVideoSec === timeSec);
      const count = Math.max(outgoing.length, incoming.length);
      return Array.from({ length: count }, (_, index) => ({
        id: `${outgoing[index]?.id ?? "none"}/${incoming[index]?.id ?? "none"}`,
        timeSec,
        outgoing: outgoing[index] ?? null,
        incoming: incoming[index] ?? null,
      }));
    });
};

// ------------------------------------------------------------------ changing

const isLongEnough = (startSec: number, endSec: number): boolean =>
  roundToMs(endSec - startSec) >= MIN_PRESENCE_SEC;

const createPresence = (
  matchLineupId: string,
  { period }: PresenceScope,
  timeInVideoSec: number,
  timeOutVideoSec: number,
): StudioPresence => ({
  id: crypto.randomUUID(),
  matchLineupId,
  periodNumber: period.periodNumber,
  timeInVideoSec,
  timeOutVideoSec,
  timeIn: "",
  timeOut: "",
  confidence: 1,
  source: MANUAL_SOURCE,
});

/**
 * Puts the changed presences of the team back into the project. All timestamps are derived again,
 * because a new analysis may have moved the start of the video.
 */
const applyTeam = (
  scope: PresenceScope,
  team: readonly StudioPresence[],
): PresenceChange => ({
  presences: [
    ...scope.presences.filter((presence) => !isInScope(scope, presence)),
    ...team,
  ].map((presence) => ({
    ...presence,
    timeIn: toVideoTimestamp(scope.videoStartUtc, presence.timeInVideoSec),
    timeOut: toVideoTimestamp(scope.videoStartUtc, presence.timeOutVideoSec),
  })),
});

/** Joins the presences of a player that touch or overlap. */
const joinPresences = (
  team: readonly StudioPresence[],
  lineupId: string,
): StudioPresence[] => {
  const joined: StudioPresence[] = [];
  const own = team
    .filter((presence) => presence.matchLineupId === lineupId)
    .toSorted((a, b) => a.timeInVideoSec - b.timeInVideoSec);
  for (const presence of own) {
    const last = joined.at(-1);
    if (last && !isLongEnough(last.timeOutVideoSec, presence.timeInVideoSec)) {
      joined[joined.length - 1] = {
        ...last,
        timeOutVideoSec: Math.max(
          last.timeOutVideoSec,
          presence.timeOutVideoSec,
        ),
      };
    } else {
      joined.push(presence);
    }
  }
  return team.flatMap((presence) =>
    presence.matchLineupId === lineupId
      ? joined.filter(({ id }) => id === presence.id)
      : [presence],
  );
};

/** Ends a presence at a moment; nothing is left of one that has just begun. */
const cutPresence = (
  presence: StudioPresence,
  timeOutVideoSec: number,
): StudioPresence[] =>
  isLongEnough(presence.timeInVideoSec, timeOutVideoSec)
    ? [{ ...presence, timeOutVideoSec }]
    : [];

const NOT_IN_WATER = "The player is not in the water at this moment.";
const ALREADY_IN_WATER = "The player is already in the water at this moment.";
const TOO_LATE = "There is no play time left for a change at this moment.";

/** Lets the chosen players play the whole period, instead of all presences entered for it. */
export const applyStartingLineup = (
  scope: PresenceScope,
  lineupIds: readonly string[],
): PresenceChange => {
  const { startSec, endSec } = scope.period;
  return applyTeam(
    scope,
    lineupIds.map((id) => createPresence(id, scope, startSec, endSec)),
  );
};

/** Removes everything that was entered for the team in the period. */
export const clearTeamPeriod = (scope: PresenceScope): PresenceChange =>
  applyTeam(scope, []);

/**
 * Replaces a player: both presences share the moment, and the substitute stays as long as the
 * other player would have. At the very beginning of a presence the substitute takes all of it,
 * which also corrects a starting lineup.
 */
export const applySubstitutionSwap = (
  scope: PresenceScope,
  outgoingId: string,
  incomingId: string,
  timeSec: number,
): PresenceChange => {
  const outgoing = findPresenceAt(scope, outgoingId, timeSec);
  if (!outgoing) return { error: NOT_IN_WATER };
  if (findPresenceAt(scope, incomingId, timeSec)) {
    return { error: ALREADY_IN_WATER };
  }
  if (!isLongEnough(timeSec, outgoing.timeOutVideoSec)) {
    return { error: TOO_LATE };
  }
  const played = cutPresence(outgoing, timeSec);
  const incoming = createPresence(
    incomingId,
    scope,
    played.length > 0 ? timeSec : outgoing.timeInVideoSec,
    outgoing.timeOutVideoSec,
  );
  const team = getTeamPresences(scope).flatMap((presence) =>
    presence === outgoing ? [...played, incoming] : [presence],
  );
  return applyTeam(scope, joinPresences(team, incomingId));
};

/** Takes a player out of the water without a substitute. */
export const applyPlayerOut = (
  scope: PresenceScope,
  lineupId: string,
  timeSec: number,
): PresenceChange => {
  const presence = findPresenceAt(scope, lineupId, timeSec);
  if (!presence) return { error: NOT_IN_WATER };
  if (!isLongEnough(timeSec, presence.timeOutVideoSec)) {
    return { error: TOO_LATE };
  }
  return applyTeam(
    scope,
    getTeamPresences(scope).flatMap((item) =>
      item === presence ? cutPresence(item, timeSec) : [item],
    ),
  );
};

/** Ends the period of a disqualified player at the moment of the foul. */
export const applyOutAtDisqualification = (
  scope: PresenceScope,
  lineupId: string,
  dqVideoTimeSec: number,
): PresenceChange =>
  applyTeam(
    scope,
    getTeamPresences(scope).flatMap((presence) =>
      presence.matchLineupId === lineupId &&
      presence.timeOutVideoSec > dqVideoTimeSec
        ? cutPresence(presence, dqVideoTimeSec)
        : [presence],
    ),
  );

const findNextPresence = (
  team: readonly StudioPresence[],
  lineupId: string,
  timeSec: number,
): StudioPresence | undefined =>
  team
    .filter(
      (presence) =>
        presence.matchLineupId === lineupId &&
        presence.timeInVideoSec >= timeSec,
    )
    .toSorted((a, b) => a.timeInVideoSec - b.timeInVideoSec)[0];

const findPreviousPresence = (
  team: readonly StudioPresence[],
  lineupId: string,
  timeSec: number,
): StudioPresence | undefined =>
  team
    .filter(
      (presence) =>
        presence.matchLineupId === lineupId &&
        presence.timeOutVideoSec <= timeSec,
    )
    .toSorted((a, b) => b.timeOutVideoSec - a.timeOutVideoSec)[0];

/** Sends a player into the water without taking anybody out. */
export const applyPlayerIn = (
  scope: PresenceScope,
  lineupId: string,
  timeSec: number,
): PresenceChange => {
  if (findPresenceAt(scope, lineupId, timeSec)) {
    return { error: ALREADY_IN_WATER };
  }
  const { startSec, endSec } = getCoveredRange(scope);
  if (!isLongEnough(timeSec, endSec)) return { error: TOO_LATE };
  const team = getTeamPresences(scope);
  const next = findNextPresence(team, lineupId, timeSec);
  const incoming = createPresence(
    lineupId,
    scope,
    isLongEnough(startSec, timeSec) ? timeSec : startSec,
    next?.timeOutVideoSec ?? endSec,
  );
  return applyTeam(scope, joinPresences([...team, incoming], lineupId));
};

/** Moments to which a substitution can move without changing any other one. */
const getMoveRange = (
  scope: PresenceScope,
  { timeSec, outgoing, incoming }: SubstitutionEntry,
): TimeRange => {
  const range = getCoveredRange(scope);
  const team = getTeamPresences(scope);
  const starts: number[] = [];
  const ends: number[] = [];
  if (outgoing) {
    const next = findNextPresence(team, outgoing.matchLineupId, timeSec);
    starts.push(outgoing.timeInVideoSec);
    ends.push(next?.timeInVideoSec ?? range.endSec);
  }
  if (incoming) {
    const previous = findPreviousPresence(
      team,
      incoming.matchLineupId,
      timeSec,
    );
    starts.push(previous?.timeOutVideoSec ?? range.startSec);
    ends.push(incoming.timeOutVideoSec);
  }
  return {
    startSec: roundToMs(Math.max(...starts) + MIN_PRESENCE_SEC),
    endSec: roundToMs(Math.min(...ends) - MIN_PRESENCE_SEC),
  };
};

/** Moves a substitution to another moment. */
export const moveSubstitution = (
  scope: PresenceScope,
  entry: SubstitutionEntry,
  timeSec: number,
): PresenceChange => {
  const { startSec, endSec } = getMoveRange(scope, entry);
  if (timeSec < startSec || timeSec > endSec) {
    // Rounded inwards, so that both of the times shown are possible.
    const fromSec = Math.ceil(startSec * TENTHS_PER_SECOND) / TENTHS_PER_SECOND;
    const toSec = Math.floor(endSec * TENTHS_PER_SECOND) / TENTHS_PER_SECOND;
    return {
      error: `Choose a time from ${formatVideoTime(fromSec)} to ${formatVideoTime(toSec)}.`,
    };
  }
  return applyTeam(
    scope,
    getTeamPresences(scope).map((presence) => {
      if (presence.id === entry.outgoing?.id) {
        return { ...presence, timeOutVideoSec: timeSec };
      }
      return presence.id === entry.incoming?.id
        ? { ...presence, timeInVideoSec: timeSec }
        : presence;
    }),
  );
};

/**
 * Takes a substitution back: the player who left goes on for as long as the substitute played, or
 * until the period ends if there was none.
 */
export const removeSubstitution = (
  scope: PresenceScope,
  { outgoing, incoming }: SubstitutionEntry,
): PresenceChange => {
  const team = getTeamPresences(scope).filter(
    (presence) => presence.id !== incoming?.id,
  );
  if (!outgoing) return applyTeam(scope, team);
  const lineupId = outgoing.matchLineupId;
  const timeOutVideoSec =
    incoming?.timeOutVideoSec ??
    findNextPresence(team, lineupId, outgoing.timeOutVideoSec)
      ?.timeOutVideoSec ??
    getCoveredRange(scope).endSec;
  const extended = team.map((presence) =>
    presence.id === outgoing.id ? { ...presence, timeOutVideoSec } : presence,
  );
  return applyTeam(scope, joinPresences(extended, lineupId));
};

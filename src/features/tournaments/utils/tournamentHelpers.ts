import type { SportLookup } from "../../../db/ttaDatabase";
import type {
  MatchWithDetailsResponse,
  TournamentResponse,
} from "../../../services/tournamentService";

export const ALL_SPORTS_FILTER = "";
export const SCHEDULED_LABEL = "Scheduled";
export const UNKNOWN_SPORT_LABEL = "Unknown Sport";
export const UNKNOWN_PLAYER_LABEL = "Unknown Player";
export const HOME_TEAM_FALLBACK = "Home Team";
export const GUEST_TEAM_FALLBACK = "Guest Team";

const DATE_TBA_LABEL = "Dates TBA";
const SCHEDULE_TBA_LABEL = "Date TBA";
const LOCALE = "en-US";

/**
 * Tournament dates carry date-only semantics, so they are rendered in UTC to avoid day shifts.
 */
export const TOURNAMENT_DATE_TIME_ZONE = "UTC";

/**
 * Returns true only when the authenticated user's subject equals the tournament owner identifier.
 */
export const isTournamentOrganizer = (
  tournament: Pick<TournamentResponse, "ownerId">,
  userSub?: string | null,
): boolean => {
  const ownerId = tournament.ownerId?.trim();
  const normalizedSub = userSub?.trim();
  if (!ownerId || !normalizedSub) return false;
  return ownerId === normalizedSub;
};

/**
 * Returns true when the user may launch TTA tracking for the tournament's matches:
 * only the tournament organizer or a global administrator.
 */
export const canTrackTournamentMatches = (
  tournament: Pick<TournamentResponse, "ownerId">,
  userSub?: string | null,
  isGlobalAdmin = false,
): boolean =>
  Boolean(isGlobalAdmin) || isTournamentOrganizer(tournament, userSub);

/**
 * Returns true when the user may track matches of at least one of the given tournaments.
 */
export const canTrackAnyTournament = (
  tournaments: readonly Pick<TournamentResponse, "ownerId">[],
  userSub?: string | null,
  isGlobalAdmin = false,
): boolean =>
  Boolean(isGlobalAdmin) ||
  tournaments.some((tournament) => isTournamentOrganizer(tournament, userSub));

const compareOptionalNumbers = (a?: number, b?: number): number => {
  const aMissing = typeof a !== "number" || !Number.isFinite(a);
  const bMissing = typeof b !== "number" || !Number.isFinite(b);
  if (aMissing && bMissing) return 0;
  if (aMissing) return 1;
  if (bMissing) return -1;
  return a - b;
};

/**
 * Returns a sorted copy of the players: cap number ascending (missing numbers last), then last name.
 */
export const sortPlayersByNumber = <
  T extends { number?: number; lastName?: string | null },
>(
  players: readonly T[],
): T[] =>
  [...players].sort(
    (a, b) =>
      compareOptionalNumbers(a.number, b.number) ||
      (a.lastName ?? "").localeCompare(b.lastName ?? ""),
  );

const parseDate = (value?: string | null): Date | null => {
  if (!value?.trim()) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const formatDay = (date: Date, timeZone?: string): string =>
  new Intl.DateTimeFormat(LOCALE, {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone,
  }).format(date);

/**
 * Formats a tournament start/end date range, e.g. "Mar 1, 2026 – Mar 5, 2026".
 */
export const formatTournamentDateRange = (
  tournament: Pick<TournamentResponse, "startDate" | "endDate">,
  timeZone: string = TOURNAMENT_DATE_TIME_ZONE,
): string => {
  const start = parseDate(tournament.startDate);
  const end = parseDate(tournament.endDate);

  if (!start) return DATE_TBA_LABEL;
  const startLabel = formatDay(start, timeZone);
  if (!end) return `From ${startLabel}`;

  const endLabel = formatDay(end, timeZone);
  return startLabel === endLabel ? startLabel : `${startLabel} – ${endLabel}`;
};

/**
 * Formats a match scheduled date and time, e.g. "Mar 1, 2026, 18:30".
 */
export const formatMatchSchedule = (
  scheduledAt?: string | null,
  timeZone?: string,
): string => {
  const date = parseDate(scheduledAt);
  if (!date) return SCHEDULE_TBA_LABEL;

  const time = new Intl.DateTimeFormat(LOCALE, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(date);

  return `${formatDay(date, timeZone)}, ${time}`;
};

/**
 * Builds a player's display name from first and last name parts.
 */
export const formatPlayerName = (player: {
  firstName?: string | null;
  lastName?: string | null;
}): string => {
  const fullName = [player.firstName?.trim(), player.lastName?.trim()]
    .filter(Boolean)
    .join(" ");
  return fullName || UNKNOWN_PLAYER_LABEL;
};

const isFiniteScore = (value?: number | null): value is number =>
  typeof value === "number" && Number.isFinite(value);

/**
 * Returns true when both match scores are recorded as finite numbers.
 */
export const hasFinalScore = (
  match: Pick<MatchWithDetailsResponse, "homeScore" | "guestScore">,
): boolean => isFiniteScore(match.homeScore) && isFiniteScore(match.guestScore);

/**
 * Formats the match score ("10 : 8") or returns the "Scheduled" status label.
 */
export const formatMatchScore = (
  match: Pick<MatchWithDetailsResponse, "homeScore" | "guestScore">,
): string =>
  hasFinalScore(match)
    ? `${String(match.homeScore)} : ${String(match.guestScore)}`
    : SCHEDULED_LABEL;

/**
 * Formats the match number label, e.g. "Match #1".
 */
export const formatMatchNumber = (matchNumber?: string | null): string => {
  const normalized = matchNumber?.trim();
  return normalized ? `Match #${normalized}` : "Match";
};

/**
 * Returns a trimmed team name or the provided fallback label.
 */
export const getTeamLabel = (
  name: string | null | undefined,
  fallback: string,
): string => name?.trim() || fallback;

/**
 * Resolves a sport display name from the loaded sports catalog.
 */
export const resolveSportName = (
  sports: readonly SportLookup[],
  sportId?: string,
): string =>
  sports.find((sport) => sport.id === sportId)?.name ?? UNKNOWN_SPORT_LABEL;

/**
 * Returns true when the value is a positive finite active players limit.
 */
export const isValidActivePlayersLimit = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

/**
 * Extracts a non-empty error message or falls back to the provided default.
 */
export const getErrorMessage = (err: unknown, fallback: string): string =>
  err instanceof Error && err.message.trim() ? err.message : fallback;

/**
 * Returns true for errors signalling that the authenticated account changed mid-operation.
 */
export const isStaleOperationError = (err: unknown): boolean =>
  err instanceof Error &&
  (err.name === "StaleUserError" || err.name === "StaleOperationError");

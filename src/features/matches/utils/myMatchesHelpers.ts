import type { MatchLookup } from "../../../db/ttaDatabase";
import type { MatchWithDetailsResponse } from "../../../services/userMatchService";
import { hasRecordedMatchResult } from "./matchResultHelpers";

export const MY_MATCHES_EMPTY_HINT =
  "Completed matches will automatically appear here once finalized.";
export const UNTRACK_BLOCKED_BY_DRAFT_ERROR =
  "Cannot untrack match: untracking is blocked to preserve the active local draft. Please complete or discard the draft before untracking the match.";
export const UNTRACK_FAILED_ERROR = "Failed to remove match tracking link.";
export const LOAD_MATCHES_FAILED_ERROR = "Failed to load tracked matches.";
export const SHARE_FAILED_ERROR = "Failed to share match.";

const METADATA_SEPARATOR = " · ";

export type TrackedTeamSide = "Home" | "Guest";

/**
 * A finalized match aggregated from every `GET /Matches/catch` row sharing its
 * `id`: one entry per match, carrying all teams tracked by the user.
 */
export type GroupedTrackedMatch = Omit<
  MatchWithDetailsResponse,
  "homeScore" | "guestScore" | "trackedTeamId"
> & {
  homeScore: number;
  guestScore: number;
  /** Unique tracked team IDs, Home first when both teams are tracked. */
  trackedTeamIds: string[];
};

/** A tracked team of a match, as offered by the Share and Untrack dialogs. */
export interface TrackedTeamOption {
  teamId: string;
  teamName: string;
  side: TrackedTeamSide;
}

/** Team context passed to `MatchReportModal`. */
export interface ReportTeamContext {
  teamId: string;
  teamName: string;
  /** Second tracked team; omitted when only one team is tracked. */
  guestTeamId?: string;
  guestTeamName?: string;
}

type MatchTeams = Pick<
  MatchWithDetailsResponse,
  "homeTeamId" | "homeTeamName" | "guestTeamId" | "guestTeamName"
>;

const getTeamSortRank = (match: MatchTeams, teamId: string): number => {
  if (teamId === match.homeTeamId) return 0;
  if (teamId === match.guestTeamId) return 1;
  return 2;
};

const isNonEmptyString = (value: string | null | undefined): value is string =>
  typeof value === "string" && value.trim() !== "";

/**
 * Deduplicates tracked team IDs and orders them deterministically: Home first,
 * then Guest, then any other team in its original order.
 */
const orderTrackedTeamIds = (
  match: MatchTeams,
  teamIds: readonly (string | null | undefined)[],
): string[] =>
  Array.from(new Set(teamIds.filter(isNonEmptyString))).toSorted(
    (a, b) => getTeamSortRank(match, a) - getTeamSortRank(match, b),
  );

/**
 * Keeps only finalized rows (finite numeric scores) and merges rows sharing a
 * match `id` into a single entry, preserving the order of first appearance.
 */
export const groupFinalizedMatches = (
  rows: readonly MatchWithDetailsResponse[],
): GroupedTrackedMatch[] => {
  const groups = new Map<string, GroupedTrackedMatch>();

  for (const row of rows) {
    if (!hasRecordedMatchResult(row)) continue;

    const { trackedTeamId, ...matchFields } = row;
    const existing = groups.get(row.id);
    const trackedTeamIds = orderTrackedTeamIds(row, [
      ...(existing?.trackedTeamIds ?? []),
      trackedTeamId,
    ]);

    groups.set(row.id, { ...(existing ?? matchFields), trackedTeamIds });
  }

  return Array.from(groups.values());
};

const toTrackedTeamOption = (
  match: MatchTeams,
  teamId: string,
): TrackedTeamOption | null => {
  if (teamId === match.homeTeamId) {
    return { teamId, teamName: match.homeTeamName, side: "Home" };
  }
  if (teamId === match.guestTeamId) {
    return { teamId, teamName: match.guestTeamName, side: "Guest" };
  }
  return null;
};

/**
 * Returns the descriptors of the (1 or 2) tracked teams of a match.
 */
export const getTrackedTeamsForMatch = (
  match: MatchTeams & Pick<GroupedTrackedMatch, "trackedTeamIds">,
): TrackedTeamOption[] =>
  match.trackedTeamIds.flatMap((teamId) => {
    const option = toTrackedTeamOption(match, teamId);
    return option ? [option] : [];
  });

/**
 * Formats a tracked team option label, e.g. "Home: Dolphins".
 */
export const formatTrackedTeamLabel = (team: TrackedTeamOption): string =>
  `${team.side}: ${team.teamName}`;

/**
 * Removes a single untracked team from a match; the match itself is removed
 * only once no tracked team remains.
 */
export const removeTrackedTeamFromMatches = (
  matches: readonly GroupedTrackedMatch[],
  matchId: string,
  teamId: string,
): GroupedTrackedMatch[] =>
  matches.flatMap((match) => {
    if (match.id !== matchId) return [match];
    const trackedTeamIds = match.trackedTeamIds.filter((id) => id !== teamId);
    return trackedTeamIds.length > 0 ? [{ ...match, trackedTeamIds }] : [];
  });

/**
 * Returns the tracked team that remains after untracking `teamId`, resolved
 * from the latest entry of the match in `matches` (falling back to `match`).
 */
export const findRemainingTrackedTeamId = (
  matches: readonly GroupedTrackedMatch[],
  match: Pick<GroupedTrackedMatch, "id" | "trackedTeamIds">,
  teamId: string,
): string | undefined => {
  const latestMatch = matches.find((entry) => entry.id === match.id) ?? match;
  return latestMatch.trackedTeamIds.find((id) => id !== teamId);
};

/**
 * Formats the optional match number and venue, e.g. "Match #3 · Pool 1".
 * Returns an empty string when neither is set.
 */
export const formatMatchMetadata = (
  match: Pick<MatchWithDetailsResponse, "matchNumber" | "venue">,
): string => {
  const parts: string[] = [];
  const matchNumber = match.matchNumber?.trim();
  if (matchNumber) parts.push(`Match #${matchNumber}`);
  const venue = match.venue?.trim();
  if (venue) parts.push(venue);
  return parts.join(METADATA_SEPARATOR);
};

/**
 * Formats the scheduled date of a match card.
 */
export const formatMatchDate = (dateStr: string): string => {
  try {
    return new Date(dateStr).toLocaleDateString(undefined, {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return dateStr;
  }
};

/**
 * Resolves the report team context strictly from the tracked teams of a match:
 * the first tracked team is the report team and, only when both teams are
 * tracked, the second one is offered by the report's team switcher. Returns
 * `null` when no tracked team is recognized.
 */
export const getReportTeamContext = (
  match: MatchTeams & Pick<GroupedTrackedMatch, "trackedTeamIds">,
): ReportTeamContext | null => {
  const [primary, secondary] = getTrackedTeamsForMatch(match);
  if (!primary) return null;

  const context: ReportTeamContext = {
    teamId: primary.teamId,
    teamName: primary.teamName,
  };
  if (!secondary) return context;

  return {
    ...context,
    guestTeamId: secondary.teamId,
    guestTeamName: secondary.teamName,
  };
};

const resolveCreatedAt = (
  match: GroupedTrackedMatch,
  existing?: MatchLookup,
): string => {
  if (match.createdAt) return match.createdAt;
  return existing?.createdAt ?? match.scheduledAt;
};

/**
 * Builds the IndexedDB cache record of a finalized match, preserving local-only
 * fields of an existing record and flagging it as a non-draft.
 */
export const toCachedMatchRecord = (
  match: GroupedTrackedMatch,
  existing?: MatchLookup,
): MatchLookup => ({
  ...existing,
  id: match.id,
  tournamentId: match.tournamentId,
  homeTeamId: match.homeTeamId,
  guestTeamId: match.guestTeamId,
  scheduledAt: match.scheduledAt,
  matchNumber: match.matchNumber ?? null,
  venue: match.venue ?? null,
  temperature: match.temperature ?? null,
  homeScore: match.homeScore,
  guestScore: match.guestScore,
  reviewVideoUrl: match.reviewVideoUrl ?? null,
  createdAt: resolveCreatedAt(match, existing),
  trackedTeamId: match.trackedTeamIds[0],
  isLocalDraft: false,
});

/**
 * Extracts a non-empty error message or falls back to the provided default.
 */
export const resolveErrorMessage = (err: unknown, fallback: string): string =>
  err instanceof Error && err.message.trim() ? err.message : fallback;

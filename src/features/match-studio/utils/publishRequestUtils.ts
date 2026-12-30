import type {
  PublishMatchStudioRequest,
  PublishMatchStudioResponse,
} from "../../../services/studioBackendService";
import {
  formatTemperatureInput,
  isValidScoreInput,
  parseTemperatureInput,
} from "../../matches/utils/matchResultHelpers";
import type {
  StudioAnalysisDraft,
  StudioDraftEvent,
  StudioPresence,
  StudioProject,
  TeamSide,
} from "../types/studioEngineTypes";
import {
  indexDefinitions,
  isScoringEvent,
  type DefinitionIndex,
} from "./eventDefinitionRules";
import { getSortedLineup } from "./lineupUtils";
import { roundCoordinate, type MatchFields } from "./reviewEditUtils";
import { getBoardSides, getCapColor } from "./teamBoardUtils";
import { toVideoTimestamp } from "./videoTimeUtils";

/** Turns the reviewed match into the request that replaces the data of its teams in TTA. */

const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_DAY = 86_400;
const MIN_TEMPERATURE = -50;
const MAX_TEMPERATURE = 60;
const MAX_URL_LENGTH = 2048;
/** TTA stores a score as a 32-bit integer. */
const MAX_SCORE = 2_147_483_647;

// ------------------------------------------------------------------ fields of the match

/** Checked fields of the match; TTA keeps what it has for every field that is `null`. */
export interface MatchResult {
  homeScore: number | null;
  guestScore: number | null;
  temperature: number | null;
  reviewVideoUrl: string | null;
  normalizeTime: boolean;
}

const formatScore = (score: number | null): string =>
  score === null ? "" : String(score);

/** Final score of the paper protocol, or `null` unless both of its totals are readable. */
const getProtocolScores = (
  { protocol }: StudioProject,
  draft: StudioAnalysisDraft,
): Record<TeamSide, number> | null => {
  const getTotal = (side: TeamSide) =>
    protocol?.scoreSummary[getCapColor(draft, side)].totalGoals ?? null;
  const home = getTotal("home");
  const guest = getTotal("guest");
  return home === null || guest === null ? null : { home, guest };
};

/** What the form shows until somebody changes it. */
export const getDefaultMatchFields = (
  project: StudioProject,
  draft: StudioAnalysisDraft,
): MatchFields => {
  const { match } = project.studioSnapshot;
  const scores = getProtocolScores(project, draft);
  return {
    homeScore: formatScore(scores?.home ?? match.homeScore),
    guestScore: formatScore(scores?.guest ?? match.guestScore),
    temperature: formatTemperatureInput(match.temperature),
    reviewVideoUrl: match.reviewVideoUrl ?? "",
    normalizeTime: true,
  };
};

const isScore = (text: string): boolean =>
  isValidScoreInput(text) && Number(text) <= MAX_SCORE;

const parseScore = (text: string): number | null =>
  isScore(text) ? Number(text) : null;

/** Reads the form; a text that is not valid counts as empty. */
export const parseMatchFields = (fields: MatchFields): MatchResult => ({
  homeScore: parseScore(fields.homeScore),
  guestScore: parseScore(fields.guestScore),
  temperature: parseTemperatureInput(fields.temperature).value,
  reviewVideoUrl: fields.reviewVideoUrl.trim() || null,
  normalizeTime: fields.normalizeTime,
});

/** Says what is wrong with the scores; `null` if they can be published. */
const checkScores = ({ homeScore, guestScore }: MatchFields): string | null => {
  const filled = [homeScore, guestScore].filter((text) => text.trim() !== "");
  if (!filled.every((text) => isScore(text))) {
    return "Enter the scores as whole numbers from 0.";
  }
  return filled.length === 1
    ? "Enter the scores of both teams or of neither."
    : null;
};

const checkTemperature = ({ temperature }: MatchFields): string | null => {
  const { isValid, value } = parseTemperatureInput(temperature);
  const isInRange =
    value === null || (value >= MIN_TEMPERATURE && value <= MAX_TEMPERATURE);
  return isValid && isInRange
    ? null
    : `Enter a temperature from ${MIN_TEMPERATURE} to ${MAX_TEMPERATURE} °C.`;
};

const checkVideoUrl = ({ reviewVideoUrl }: MatchFields): string | null =>
  reviewVideoUrl.trim().length > MAX_URL_LENGTH
    ? `Shorten the video URL to at most ${MAX_URL_LENGTH} characters.`
    : null;

/** Lists everything in the form that TTA would refuse. */
export const checkMatchFields = (fields: MatchFields): string[] =>
  [checkScores(fields), checkTemperature(fields), checkVideoUrl(fields)].filter(
    (message) => message !== null,
  );

// ------------------------------------------------------------------ published teams

/** Reviewed match: the draft already holds the events and anchors of the reviewer. */
export interface ReviewedMatch {
  project: StudioProject;
  draft: StudioAnalysisDraft;
}

/** Team whose stored data is replaced. */
export interface PublishedTeam {
  side: TeamSide;
  id: string;
  name: string;
  lineupIds: ReadonlySet<string>;
}

export const getPublishedTeams = (project: StudioProject): PublishedTeam[] =>
  getBoardSides(project).map((side) => ({
    side,
    id: project.studioSnapshot.teams[side].id,
    name: project.studioSnapshot.teams[side].name,
    lineupIds: new Set(
      getSortedLineup(project.studioSnapshot, side).map(({ id }) => id),
    ),
  }));

export const getTeamEvents = (
  { draft }: ReviewedMatch,
  { side }: PublishedTeam,
): StudioDraftEvent[] =>
  draft.events.filter(({ teamSide }) => teamSide === side);

export const getTeamPresences = (
  { project }: Pick<ReviewedMatch, "project">,
  { lineupIds }: PublishedTeam,
): StudioPresence[] =>
  project.presences.filter(({ matchLineupId }) => lineupIds.has(matchLineupId));

/** What the answer of TTA says about the teams that were sent. */
export interface PublishConfirmation {
  confirmed: PublishedTeam[];
  unconfirmed: PublishedTeam[];
  /** Confirmed teams whose clean time was computed. */
  normalized: PublishedTeam[];
}

/** An answer that names no teams confirms none of them. */
export const getPublishConfirmation = (
  teams: readonly PublishedTeam[],
  { publishedTeamIds, normalizedTeamIds }: PublishMatchStudioResponse,
): PublishConfirmation => {
  const publishedIds = new Set(publishedTeamIds);
  const normalizedIds = new Set(normalizedTeamIds);
  const confirmed = teams.filter(({ id }) => publishedIds.has(id));
  return {
    confirmed,
    unconfirmed: teams.filter(({ id }) => !publishedIds.has(id)),
    normalized: confirmed.filter(({ id }) => normalizedIds.has(id)),
  };
};

/** Identifies the stays in the water that would be published, in whatever order they are. */
export const getPresencesFingerprint = (project: StudioProject): string => {
  const rows = getPublishedTeams(project)
    .flatMap((team) => getTeamPresences({ project }, team))
    .toSorted((a, b) => (a.id < b.id ? -1 : 1))
    .map((presence) => [
      presence.id,
      presence.matchLineupId,
      presence.periodNumber,
      presence.timeInVideoSec,
      presence.timeOutVideoSec,
    ]);
  return JSON.stringify(rows);
};

// ------------------------------------------------------------------ request

/** Tells whether TTA can store a clean time, which must be shorter than a day. */
export const isCleanTime = (timeSec: number | null): timeSec is number =>
  timeSec !== null && timeSec >= 0 && timeSec < SECONDS_PER_DAY;

/** Formats seconds as a .NET `TimeSpan`, e.g. `00:07:05`. */
export const formatTimeSpan = (timeSec: number): string => {
  const totalSec = Math.floor(timeSec);
  return [
    Math.floor(totalSec / SECONDS_PER_HOUR),
    Math.floor((totalSec % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE),
    totalSec % SECONDS_PER_MINUTE,
  ]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
};

type EventRequest = NonNullable<PublishMatchStudioRequest["events"]>[number];
type AnchorRequest = NonNullable<PublishMatchStudioRequest["anchors"]>[number];
type PresenceRequest = NonNullable<
  PublishMatchStudioRequest["presences"]
>[number];

const toEventRequest = (
  event: StudioDraftEvent,
  definitionsById: DefinitionIndex,
): EventRequest => {
  const { normalizedMatchTimeSec: cleanSec } = event;
  const hasCleanTime = isCleanTime(cleanSec);
  return {
    id: event.id,
    matchLineupId: event.matchLineupId ?? undefined,
    eventDefinitionId: event.eventDefinitionId,
    periodNumber: event.periodNumber,
    eventTimestamp: event.eventTimestamp,
    isLeadToGoal: event.isLeadToGoal && !isScoringEvent(event, definitionsById),
    locationX: roundCoordinate(event.locationX),
    locationY: roundCoordinate(event.locationY),
    shotLocationX: roundCoordinate(event.shotLocationX),
    shotLocationY: roundCoordinate(event.shotLocationY),
    videoTimeSec: event.videoTimeSec,
    normalizedMatchTime: hasCleanTime ? formatTimeSpan(cleanSec) : null,
    // TTA refuses a locked event without its clean time.
    isNormalizedTimeLocked: event.isNormalizedTimeLocked && hasCleanTime,
  };
};

/**
 * Gives every team its own copy of the anchors. An anchor of the draft applies to the match, but
 * TTA stores it for one team and refuses an id that is used twice.
 */
const toAnchorRequests = (
  { timeAnchors }: StudioAnalysisDraft,
  teams: readonly PublishedTeam[],
  createId: () => string,
): AnchorRequest[] =>
  teams.flatMap((team) =>
    timeAnchors.map(({ periodNumber, type, timestamp, videoTimeSec }) => ({
      id: createId(),
      teamId: team.id,
      periodNumber,
      type,
      timestamp,
      videoTimeSec,
    })),
  );

/** The stored timestamps may still count from the start of an earlier video. */
const toPresenceRequest = (
  presence: StudioPresence,
  videoStartUtc: string,
): PresenceRequest => ({
  id: presence.id,
  matchLineupId: presence.matchLineupId,
  periodNumber: presence.periodNumber,
  timeIn: toVideoTimestamp(videoStartUtc, presence.timeInVideoSec),
  timeOut: toVideoTimestamp(videoStartUtc, presence.timeOutVideoSec),
  timeInVideoSec: presence.timeInVideoSec,
  timeOutVideoSec: presence.timeOutVideoSec,
});

/**
 * Builds the request that publishes a reviewed match. Check it with `validatePublishReadiness`
 * first, because TTA refuses the whole request for a single wrong item.
 *
 * @param createId - Creates the ids of the anchors, which are new in every request.
 */
export const buildPublishMatchStudioRequest = (
  match: ReviewedMatch,
  result: MatchResult,
  createId: () => string = () => crypto.randomUUID(),
): PublishMatchStudioRequest => {
  const teams = getPublishedTeams(match.project);
  const { videoStartUtc } = match.draft.videoMetadata;
  const definitionsById = indexDefinitions(
    match.project.studioSnapshot.eventDefinitions,
  );
  return {
    teamIds: teams.map(({ id }) => id),
    events: teams
      .flatMap((team) => getTeamEvents(match, team))
      .map((event) => toEventRequest(event, definitionsById)),
    anchors: toAnchorRequests(match.draft, teams, createId),
    presences: teams
      .flatMap((team) => getTeamPresences(match, team))
      .map((presence) => toPresenceRequest(presence, videoStartUtc)),
    ...result,
  };
};

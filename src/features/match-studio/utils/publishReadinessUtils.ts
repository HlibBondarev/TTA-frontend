import type {
  StudioDraftEvent,
  StudioDraftTimeAnchor,
  StudioPresence,
  TeamSide,
  TimeAnchorType,
} from "../types/studioEngineTypes";
import {
  indexDefinitions,
  isScoringDefinition,
  isScoringEvent,
  type DefinitionIndex,
} from "./eventDefinitionRules";
import {
  checkMatchFields,
  getPublishedTeams,
  getTeamEvents,
  getTeamPresences,
  isCleanTime,
  parseMatchFields,
  type PublishedTeam,
  type ReviewedMatch,
} from "./publishRequestUtils";
import type { MatchFields } from "./reviewEditUtils";
import { compareEvents } from "./reviewTimelineUtils";
import { isJobActive } from "./studioFormatUtils";
import { getStaleNotices } from "./studioSteps";
import { getBoardSides } from "./teamBoardUtils";
import {
  parseTimestampUs,
  roundToMs,
  toVideoTimestamp,
  US_PER_SECOND,
} from "./videoTimeUtils";

/**
 * Checks a reviewed match before it is published. The blockers are the rules of the .NET backend
 * and its database, which refuse the whole match for a single wrong item.
 */

/** TTA accepts times this far in the future, because the clocks of two computers may differ. */
const FUTURE_TOLERANCE_SEC = 5 * 60;
const MS_PER_SECOND = 1000;

export interface PublishIssue {
  message: string;
  /** First event with the problem. */
  eventId?: string;
  /** Whether saving the project solves it. */
  isSolvedBySaving?: boolean;
}

export interface PublishReadiness {
  /** Without these the match can be published. */
  blockers: PublishIssue[];
  /** Things that are worth a look but may be right. */
  warnings: PublishIssue[];
}

/** Everything besides the reviewed match that decides about publishing. */
export interface PublishContext {
  matchFields: MatchFields;
  /** Current time in milliseconds since the epoch. */
  nowMs: number;
  /** Whether a request that changes the project is running. */
  isActionPending: boolean;
  /** Whether a newer draft than the reviewed one is on its way. */
  isDraftLoading: boolean;
  /** Why the newer draft could not be loaded; `null` if the reviewed one is the latest. */
  draftError: string | null;
  isProjectDirty: boolean;
  /** Protocol events whose player was not in the water. */
  substitutionWarningCount: number;
}

/** What is going to be published, collected once for all checks. */
interface PublishScope extends ReviewedMatch, PublishContext {
  teams: PublishedTeam[];
  /** Events of the published teams in match order. */
  events: StudioDraftEvent[];
  presences: StudioPresence[];
  definitionsById: DefinitionIndex;
}

type Check = (scope: PublishScope) => PublishIssue[];

const createScope = (
  match: ReviewedMatch,
  context: PublishContext,
): PublishScope => {
  const teams = getPublishedTeams(match.project);
  return {
    ...match,
    ...context,
    teams,
    events: teams
      .flatMap((team) => getTeamEvents(match, team))
      .toSorted(compareEvents),
    presences: teams.flatMap((team) => getTeamPresences(match, team)),
    definitionsById: indexDefinitions(
      match.project.studioSnapshot.eventDefinitions,
    ),
  };
};

// ------------------------------------------------------------------ messages

const count = (total: number, noun: string): string =>
  `${total} ${noun}${total === 1 ? "" : "s"}`;

/** Reports events with the same problem as one issue. */
const reportEvents = (
  events: readonly StudioDraftEvent[],
  problem: string,
): PublishIssue[] =>
  events.length === 0
    ? []
    : [
        {
          message: `${count(events.length, "event")} ${problem}`,
          eventId: events[0].id,
        },
      ];

const reportIf = (isProblem: boolean, message: string): PublishIssue[] =>
  isProblem ? [{ message }] : [];

const listPeriods = (periods: readonly number[]): string =>
  periods.map((period) => `P${period}`).join(", ");

// ------------------------------------------------------------------ clean time

/** Anchors that let the game clock run and those that stop it. */
const RUNNING_TYPES: ReadonlySet<TimeAnchorType> = new Set([
  "PeriodStart",
  "StoppageEnd",
]);

/**
 * Tells whether the anchors of a period contain any play, exactly like the database
 * (`get_team_period_active_segments`): the clock starts and is stopped by the very next anchor.
 */
export const hasActivePlay = (
  anchors: readonly StudioDraftTimeAnchor[],
  periodNumber: number,
): boolean => {
  const steps = anchors
    .filter((anchor) => anchor.periodNumber === periodNumber)
    .map(({ type, timestamp }) => ({
      isRunning: RUNNING_TYPES.has(type),
      timeUs: parseTimestampUs(timestamp),
    }))
    // At the same moment the clock is stopped before it starts again.
    .toSorted(
      (a, b) =>
        a.timeUs - b.timeUs || Number(a.isRunning) - Number(b.isRunning),
    );
  return steps.some((step, index) => {
    const next = steps.at(index + 1);
    return (
      next !== undefined &&
      step.isRunning &&
      !next.isRunning &&
      next.timeUs > step.timeUs
    );
  });
};

/** Periods whose events still need a clean time, which TTA derives from the anchors. */
const getPeriodsToNormalize = ({
  events,
  matchFields,
}: PublishScope): number[] =>
  matchFields.normalizeTime
    ? [
        ...new Set(
          events
            .filter((event) => !event.isNormalizedTimeLocked)
            .map((event) => event.periodNumber),
        ),
      ]
    : [];

const checkActivePlay: Check = (scope) => {
  const periods = getPeriodsToNormalize(scope).filter(
    (period) => !hasActivePlay(scope.draft.timeAnchors, period),
  );
  return reportIf(
    periods.length > 0,
    `The time anchors show no play in ${listPeriods(periods)}. Add the start and the end of the period, or turn off "Normalize clean time".`,
  );
};

const checkPeriodBorders: Check = (scope) => {
  const { timeAnchors } = scope.draft;
  const hasBorder = (period: number, border: TimeAnchorType) =>
    timeAnchors.some(
      ({ periodNumber, type }) => periodNumber === period && type === border,
    );
  const periods = getPeriodsToNormalize(scope).filter(
    (period) =>
      hasActivePlay(timeAnchors, period) &&
      !(hasBorder(period, "PeriodStart") && hasBorder(period, "PeriodEnd")),
  );
  return reportIf(
    periods.length > 0,
    `The start or the end of ${listPeriods(periods)} has no time anchor, so the clean time of its events may be wrong.`,
  );
};

// ------------------------------------------------------------------ blockers

const checkJobs: Check = ({ project, isActionPending }) =>
  reportIf(
    isActionPending ||
      isJobActive(project.stitchState) ||
      isJobActive(project.analysisState),
    "The project is being processed. Wait until that has finished.",
  );

/** The previous draft can still be looked at, but its events are outdated. */
const checkDraft: Check = ({ isDraftLoading, draftError }) => {
  if (isDraftLoading) {
    return [{ message: "A new draft is being loaded. Wait until it is shown." }];
  }
  return reportIf(
    draftError !== null,
    `The latest draft could not be loaded, so the events may be outdated: ${draftError} Retry that at the top of this step.`,
  );
};

/** A team that was never analyzed would lose all of its data in TTA. */
const checkAnalyzedTeams: Check = ({ teams, draft }) => {
  const analyzedSides = getBoardSides(draft);
  const names = teams
    .filter(({ side }) => !analyzedSides.includes(side))
    .map(({ name }) => name);
  return reportIf(
    names.length > 0,
    `The draft was made without ${names.join(" and ")}. Analyze the match again.`,
  );
};

const checkPlayers: Check = ({ events }) =>
  reportEvents(
    events.filter(({ matchLineupId }) => matchLineupId === null),
    "without a player. Choose the player or delete the event.",
  );

const checkLineups: Check = ({ events, teams }) => {
  const lineups = new Map(teams.map((team) => [team.side, team.lineupIds]));
  return reportEvents(
    events.filter(
      ({ matchLineupId, teamSide }) =>
        matchLineupId !== null && !lineups.get(teamSide)?.has(matchLineupId),
    ),
    "with a player who is not in the lineup of the team. Choose another player.",
  );
};

const checkGoals: Check = ({ events, definitionsById }) =>
  reportEvents(
    events.filter(
      (event) => event.isLeadToGoal && isScoringEvent(event, definitionsById),
    ),
    "marked as Lead→Goal although a goal cannot lead to one. Clear the mark.",
  );

const checkLockedTimes: Check = ({ events }) =>
  reportEvents(
    events.filter(
      ({ isNormalizedTimeLocked, normalizedMatchTimeSec }) =>
        isNormalizedTimeLocked && !isCleanTime(normalizedMatchTimeSec),
    ),
    "with a protocol time that cannot be stored. Delete the event and add it again.",
  );

const checkFutureTimes: Check = ({ events, presences, draft, nowMs }) => {
  const { videoStartUtc } = draft.videoMetadata;
  const limitUs =
    (nowMs / MS_PER_SECOND + FUTURE_TOLERANCE_SEC) * US_PER_SECOND;
  const timestamps = [
    ...events.map((event) => event.eventTimestamp),
    ...draft.timeAnchors.map((anchor) => anchor.timestamp),
    ...presences.map((presence) =>
      toVideoTimestamp(videoStartUtc, presence.timeOutVideoSec),
    ),
  ];
  return reportIf(
    timestamps.some((timestamp) => parseTimestampUs(timestamp) > limitUs),
    "Some events, anchors or players in the water lie in the future. Check the date of the match and analyze it again.",
  );
};

const checkPresences: Check = ({ presences }) => {
  const empty = presences.filter(
    ({ timeInVideoSec, timeOutVideoSec }) =>
      roundToMs(timeOutVideoSec - timeInVideoSec) <= 0,
  );
  return reportIf(
    empty.length > 0,
    `${count(empty.length, "stay")} in the water without any duration. Correct the substitutions in Step 3.`,
  );
};

const checkForm: Check = ({ matchFields }) =>
  checkMatchFields(matchFields).map((message) => ({ message }));

const BLOCKER_CHECKS: readonly Check[] = [
  checkJobs,
  checkDraft,
  checkAnalyzedTeams,
  checkPlayers,
  checkLineups,
  checkGoals,
  checkLockedTimes,
  checkActivePlay,
  checkFutureTimes,
  checkPresences,
  checkForm,
];

// ------------------------------------------------------------------ warnings

const checkOpenReviews: Check = ({ events }) =>
  reportEvents(
    events.filter(
      ({ needsReview, matchLineupId }) => needsReview && matchLineupId !== null,
    ),
    "that nobody has reviewed yet.",
  );

/** A goal may have been deleted or corrected after the analysis had found its cause. */
const checkGoalCauses: Check = ({ events, definitionsById }) => {
  const goalIds = new Set(
    events
      .filter((event) => isScoringEvent(event, definitionsById))
      .map(({ id }) => id),
  );
  return reportEvents(
    events.filter(
      ({ isLeadToGoal, leadsToEventId }) =>
        isLeadToGoal && leadsToEventId !== null && !goalIds.has(leadsToEventId),
    ),
    "marked as Lead→Goal whose goal is no longer in the list.",
  );
};

const checkMissingEvents: Check = ({ teams, events }) => {
  const names = teams
    .filter(({ side }) => !events.some(({ teamSide }) => teamSide === side))
    .map(({ name }) => name);
  return reportIf(
    names.length > 0,
    `There are no events of ${names.join(" and ")}. Everything that TTA has of the team will be deleted.`,
  );
};

/**
 * Points that an event brings a team. A conceded goal brings none, because the event of the team
 * that has scored counts already; an own goal counts for the other team.
 */
const getPoints = (
  { eventDefinitionId, teamSide }: StudioDraftEvent,
  side: TeamSide,
  definitionsById: DefinitionIndex,
): number => {
  const definition = definitionsById.get(eventDefinitionId);
  if (!definition) return 0;
  const { isPositive, isOwnGoal, score } = definition;
  const isCredited =
    teamSide === side ? isPositive : !isPositive && isOwnGoal === true;
  return isCredited ? score : 0;
};

const LEGACY_OWN_GOAL_NOTE =
  " This older snapshot has no own-goal flag, so own goals of the other team are not counted.";

/**
 * Tells whether an event of the opponent may be an own goal that an older snapshot does not mark as
 * one. It may just as well be a conceded goal, so it cannot be counted.
 */
const isUnmarkedGoal = (
  { eventDefinitionId, teamSide }: StudioDraftEvent,
  side: TeamSide,
  definitionsById: DefinitionIndex,
): boolean => {
  const definition = definitionsById.get(eventDefinitionId);
  return (
    teamSide !== side &&
    definition !== undefined &&
    isScoringDefinition(definition) &&
    !definition.isPositive &&
    definition.isOwnGoal === undefined
  );
};

/** An own goal is only known to the other team if both teams are published. */
const checkScores: Check = ({
  teams,
  events,
  matchFields,
  definitionsById,
}) => {
  const { homeScore, guestScore } = parseMatchFields(matchFields);
  const scores = { home: homeScore, guest: guestScore };
  return teams.flatMap(({ side, name }) => {
    const points = events
      .map((event) => getPoints(event, side, definitionsById))
      .reduce((total, value) => total + value, 0);
    const score = scores[side];
    if (score === null || score === points) return [];
    const mayMissOwnGoals =
      score > points &&
      events.some((event) => isUnmarkedGoal(event, side, definitionsById));
    const note = mayMissOwnGoals ? LEGACY_OWN_GOAL_NOTE : "";
    return [
      {
        message: `The final score of ${name} is ${score}, but the events in the list add up to ${points}.${note}`,
      },
    ];
  });
};

const checkSubstitutions: Check = ({ substitutionWarningCount }) =>
  reportIf(
    substitutionWarningCount > 0,
    `${count(substitutionWarningCount, "missed substitution")}: the protocol names a player who was not in the water. Check Step 3.`,
  );

const checkRosterHints: Check = ({ draft, teams }) => {
  const hints = draft.unplacedRosterHints.filter(({ teamSide }) =>
    teams.some(({ side }) => side === teamSide),
  );
  return reportIf(
    hints.length > 0,
    `${count(hints.length, "roster foul")} of the protocol without a row on its timeline. Check that the list has them.`,
  );
};

const checkStaleData: Check = ({ project }) =>
  getStaleNotices(project).map((message) => ({ message }));

const checkUnsavedChanges: Check = ({ isProjectDirty }) =>
  isProjectDirty
    ? [
        {
          message:
            "The changes of Steps 1 to 3 are not saved in the engine yet. They are published as you see them.",
          isSolvedBySaving: true,
        },
      ]
    : [];

const WARNING_CHECKS: readonly Check[] = [
  checkOpenReviews,
  checkGoalCauses,
  checkMissingEvents,
  checkPeriodBorders,
  checkScores,
  checkSubstitutions,
  checkRosterHints,
  checkStaleData,
  checkUnsavedChanges,
];

/** Lists what prevents publishing a reviewed match, and what should be looked at before. */
export const validatePublishReadiness = (
  match: ReviewedMatch,
  context: PublishContext,
): PublishReadiness => {
  const scope = createScope(match, context);
  const run = (checks: readonly Check[]) =>
    checks.flatMap((check) => check(scope));
  return { blockers: run(BLOCKER_CHECKS), warnings: run(WARNING_CHECKS) };
};

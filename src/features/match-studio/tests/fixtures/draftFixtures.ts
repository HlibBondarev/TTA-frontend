import type {
  StoppageReason,
  StudioAnalysisDraft,
  StudioDraftDiagnostics,
  StudioDraftEvent,
  StudioDraftTimeAnchor,
  StudioEventDefinition,
  StudioPresence,
  StudioProject,
  StudioSnapshot,
  TeamSide,
  TimeAnchorType,
  VisualSubstitutionHint,
} from "../../types/studioEngineTypes";
import { toVideoTimestamp } from "../../utils/videoTimeUtils";
import {
  createAnalysisState,
  createLineup,
  createProject,
  createSnapshot,
  createStitchedState,
  getLineupId,
  MATCH_ID,
  PROJECT_ID,
} from "./studioFixtures";
import {
  WATER_POLO_DEFINITIONS,
  WATER_POLO_EVENT_IDS,
  WATER_POLO_PAIRS,
} from "./waterPoloCatalog";

/**
 * Synthetic analysis of a match of two periods with ten players per team. The first period is
 * recorded from 0 to 600 seconds of the review video, the second one from 600 to 1200.
 */

export const VIDEO_START = "2026-12-05T10:00:00Z";
const LINEUP_SIZE = 10;
const VIDEO_SEC = 1200;

const EVENT_NAMES: ReadonlyMap<string, string> = new Map(
  WATER_POLO_DEFINITIONS.map(({ id, name }) => [id, name]),
);

/** Definitions of the real match snapshots of TTA, with changes by their id. */
export const createDefinitions = (
  changes: Readonly<Record<string, Partial<StudioEventDefinition>>> = {},
): StudioEventDefinition[] =>
  WATER_POLO_DEFINITIONS.map((definition) => ({
    ...definition,
    ...changes[definition.id],
  }));

export const createMatchSnapshot = (
  changes: Partial<StudioSnapshot> = {},
): StudioSnapshot =>
  createSnapshot({
    homeLineup: createLineup("home", LINEUP_SIZE),
    guestLineup: createLineup("guest", LINEUP_SIZE),
    eventDefinitions: createDefinitions(),
    eventDefinitionPairs: [...WATER_POLO_PAIRS],
    ...changes,
  });

export const createAnchor = (
  type: TimeAnchorType,
  periodNumber: number,
  videoTimeSec: number,
  stoppageReason: StoppageReason | null = null,
): StudioDraftTimeAnchor => ({
  id: `${type}-${periodNumber}-${videoTimeSec}`,
  periodNumber,
  type,
  videoTimeSec,
  timestamp: toVideoTimestamp(VIDEO_START, videoTimeSec),
  confidence: 0.9,
  needsReview: false,
  evidence: null,
  stoppageReason,
});

/** Goals at 100 and 700 seconds and a timeout at 300 seconds stop the game for a minute. */
export const createAnchors = (): StudioDraftTimeAnchor[] => [
  createAnchor("PeriodStart", 1, 10),
  createAnchor("StoppageStart", 1, 100, "goal"),
  createAnchor("StoppageEnd", 1, 160),
  createAnchor("StoppageStart", 1, 300, "timeout"),
  createAnchor("StoppageEnd", 1, 360),
  createAnchor("PeriodEnd", 1, 580),
  createAnchor("PeriodStart", 2, 620),
  createAnchor("StoppageStart", 2, 700, "goal"),
  createAnchor("StoppageEnd", 2, 760),
  createAnchor("PeriodEnd", 2, 1190),
];

/** An event of the protocol that names a player, or nobody without a cap number. */
export const createDraftEvent = (
  eventDefinitionId: string,
  teamSide: TeamSide,
  capNumber: number | null,
  videoTimeSec: number,
  changes: Partial<StudioDraftEvent> = {},
): StudioDraftEvent => ({
  id: `${EVENT_NAMES.get(eventDefinitionId)}-${teamSide}-${capNumber}-${videoTimeSec}`,
  eventDefinitionId,
  promptCode: "TEST",
  eventName: EVENT_NAMES.get(eventDefinitionId) ?? "",
  isPositive: false,
  isShot: false,
  periodNumber: videoTimeSec < VIDEO_SEC / 2 ? 1 : 2,
  videoTimeSec,
  eventTimestamp: toVideoTimestamp(VIDEO_START, videoTimeSec),
  isLeadToGoal: false,
  matchLineupId: capNumber === null ? null : getLineupId(teamSide, capNumber),
  resolvedCapNumber: capNumber,
  candidateLineupIds: [],
  actorBboxNormalized: null,
  poolZoneHint: null,
  eventConfidence: 0.95,
  capConfidence: null,
  needsReview: false,
  reviewReasons: [],
  locationX: null,
  locationY: null,
  shotLocationX: null,
  shotLocationY: null,
  teamSide,
  teamId: teamSide,
  isTeamEvent: false,
  source: "protocol",
  normalizedMatchTimeSec: null,
  isNormalizedTimeLocked: false,
  leadsToEventId: null,
  capColor: teamSide === "home" ? "white" : "blue",
  mirroredEventId: null,
  protocolRowIndex: null,
  actionCode: "В",
  hasCropSheet: false,
  hasRetryCropSheet: false,
  ...changes,
});

/** A goal of the home team, and the same action as the guest team sees it. */
export const createGoalPair = (
  capNumber: number | null,
  videoTimeSec: number,
  changes: Partial<StudioDraftEvent> = {},
): [goal: StudioDraftEvent, conceded: StudioDraftEvent] => {
  const { goal: goalId, goalConceded } = WATER_POLO_EVENT_IDS;
  const goal = createDraftEvent(goalId, "home", capNumber, videoTimeSec, {
    source: "visual",
    isShot: true,
    ...changes,
  });
  const conceded = createDraftEvent(goalConceded, "guest", 1, videoTimeSec, {
    source: "visual",
    ...changes,
  });
  return [
    { ...goal, mirroredEventId: conceded.id },
    { ...conceded, mirroredEventId: goal.id },
  ];
};

const NO_TOKENS = {
  callCount: 0,
  promptTokens: null,
  candidatesTokens: null,
  thoughtsTokens: null,
  cachedContentTokens: null,
  totalTokens: null,
};
const NO_USAGE = { model: null, usage: NO_TOKENS, estimatedCost: null };

export const createDiagnostics = (
  changes: Partial<StudioDraftDiagnostics> = {},
): StudioDraftDiagnostics => ({
  pass1ChunksProcessed: 4,
  pass1CachedChunks: 0,
  pass1RawObservationCount: 200,
  physicalEventCount: 150,
  pass2WindowsProcessed: 100,
  resolvedActorCount: 110,
  unresolvedActorCount: 24,
  protocolMatchedCount: 20,
  protocolInterpolatedCount: 2,
  protocolOutsideCoverageCount: 0,
  protocolRefinedCount: 0,
  protocolDroppedFalseGoals: 0,
  protocolDroppedVisualEvents: 0,
  prunedGoalStoppages: 0,
  warnings: [],
  attributionWarnings: [],
  timingsSec: {},
  geminiUsage: {
    pass1: NO_USAGE,
    verifier: NO_USAGE,
    pass2: NO_USAGE,
    total: NO_TOKENS,
    estimatedCost: null,
  },
  pass2Runs: [],
  ...changes,
});

export const createDraft = (
  changes: Partial<StudioAnalysisDraft> = {},
): StudioAnalysisDraft => ({
  schemaVersion: "1.0",
  draftId: "draft-1",
  revision: 1,
  projectId: PROJECT_ID,
  matchId: MATCH_ID,
  createdAt: "2026-12-06T09:00:00Z",
  updatedAt: "2026-12-06T09:00:00Z",
  mode: "dual_team",
  singleTeamSide: null,
  homeTeamId: "home",
  guestTeamId: "guest",
  capColors: {
    homeCapColor: "white",
    guestCapColor: "blue",
    source: "protocol",
  },
  videoMetadata: {
    durationSec: VIDEO_SEC,
    width: 1920,
    height: 1080,
    fps: 59.94,
    hasAudio: true,
    videoStartUtc: VIDEO_START,
    videoStartUtcSource: "provided",
  },
  modelMetadata: {
    pass1VlmModel: "test",
    detectorProvider: "test",
    detectorModel: "test",
    tracker: "test",
    capResolver: "test",
    pass2CapModel: null,
    verifierModel: null,
    verifierFastModel: null,
  },
  events: [],
  timeAnchors: createAnchors(),
  offCameraSubstitutionWarnings: [],
  visualSubstitutionHints: [],
  unplacedRosterHints: [],
  diagnostics: createDiagnostics(),
  ...changes,
});

/** The video shows a home player who may be on the bench. */
export const createVisualHint = (
  capNumber: number,
  videoTimeSec: number,
  changes: Partial<VisualSubstitutionHint> = {},
): VisualSubstitutionHint => ({
  eventId: `hint-${capNumber}-${videoTimeSec}`,
  teamSide: "home",
  matchLineupId: getLineupId("home", capNumber),
  capNumber,
  periodNumber: videoTimeSec < VIDEO_SEC / 2 ? 1 : 2,
  videoTimeSec,
  eventName: "Steal",
  capConfidence: 0.92,
  reason: "VISUAL_CAP_ON_BENCH",
  message: `The video shows #${capNumber}, who is on the bench.`,
  ...changes,
});

export const createPresence = (
  side: TeamSide,
  capNumber: number,
  timeInVideoSec: number,
  timeOutVideoSec: number,
  periodNumber = 1,
): StudioPresence => ({
  id: `presence-${side}-${capNumber}-${timeInVideoSec}`,
  matchLineupId: getLineupId(side, capNumber),
  periodNumber,
  timeInVideoSec,
  timeOutVideoSec,
  timeIn: toVideoTimestamp(VIDEO_START, timeInVideoSec),
  timeOut: toVideoTimestamp(VIDEO_START, timeOutVideoSec),
  confidence: 1,
  source: "manual_studio",
});

/** Players who are in the water for the whole first period. */
export const createStartingPresences = (
  side: TeamSide,
  capNumbers: readonly number[] = [1, 2, 3, 4, 5, 6, 7],
): StudioPresence[] =>
  capNumbers.map((capNumber) => createPresence(side, capNumber, 10, 580));

/** Two clips of 600 seconds, one per period. */
export const createMatchVideo = () => {
  const stitched = createStitchedState();
  const [segment] = stitched.segmentMap?.segments ?? [];
  return createStitchedState({
    completedAt: "2026-12-06T08:30:00Z",
    segmentMap: {
      totalDurationSec: VIDEO_SEC,
      reviewWidth: 1920,
      reviewHeight: 1080,
      reviewFps: 59.94,
      segments: [1, 2].map((periodNumber, segmentIndex) => ({
        ...segment,
        segmentIndex,
        periodNumber,
        stitchedStartSec: segmentIndex * 600,
        stitchedEndSec: periodNumber * 600,
      })),
    },
  });
};

/** Project whose video is stitched and analyzed. */
export const createAnalyzedProject = (
  changes: Partial<StudioProject> = {},
): StudioProject =>
  createProject({
    studioSnapshot: createMatchSnapshot(),
    stitchState: createMatchVideo(),
    analysisState: createAnalysisState({
      status: "completed",
      hasDraft: true,
      completedAt: "2026-12-06T09:00:00Z",
    }),
    ...changes,
  });

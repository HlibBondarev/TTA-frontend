import { vi } from "vitest";
import type { JobPanelProps } from "../../components/StitchPanel";
import type { StudioEngineClient } from "../../services/studioEngineClient";
import type {
  ParsedProtocolEvent,
  ProtocolEventCells,
  ProtocolParseResponse,
  ProtocolRosterEntry,
  StudioAnalysisState,
  StudioClipProbe,
  StudioHealthResponse,
  StudioJobState,
  StudioLineupPlayer,
  StudioNativeCropResult,
  StudioPeriodClip,
  StudioProject,
  StudioProjectSummary,
  StudioSnapshot,
  StudioStitchState,
  TeamSide,
} from "../../types/studioEngineTypes";
import { GOALKEEPER_POSITION_ID } from "../../utils/lineupUtils";
import { revalidateProtocol } from "../../utils/protocolChecksumUtils";
import { EVENT_DEFINITION_ID_BY_ACTION } from "../../utils/protocolConstants";

/** Synthetic data of a small match: two periods, five players per team. */

const LINEUP_SIZE = 5;
/** System id of the only sport that the engine supports. */
const WATER_POLO_ID = "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f5f";

const createId = (group: number, number: number): string =>
  `${group}0000000-0000-4000-8000-${String(number).padStart(12, "0")}`;

export const MATCH_ID = createId(3, 1);
export const PROJECT_ID = createId(4, 1);

export const getLineupId = (side: TeamSide, capNumber: number): string =>
  createId(side === "home" ? 1 : 2, capNumber);

export const createLineup = (
  side: TeamSide,
  size = LINEUP_SIZE,
): StudioLineupPlayer[] =>
  Array.from({ length: size }, (_, index) => {
    const number = index + 1;
    const id = getLineupId(side, number);
    const isGoalkeeper = number === 1;
    return {
      id,
      playerRosterId: id,
      firstName: side === "home" ? "Leo" : "Finn",
      lastName: `Player${number}`,
      number,
      positionId: isGoalkeeper ? GOALKEEPER_POSITION_ID : createId(6, 1),
      positionName: isGoalkeeper ? "Goalkeeper" : "Field Player",
      positionShortName: isGoalkeeper ? "GK" : "FP",
    };
  });

export const createSnapshot = (
  changes: Partial<StudioSnapshot> = {},
): StudioSnapshot => ({
  match: {
    id: MATCH_ID,
    tournamentId: createId(3, 2),
    tournamentName: "Sample Cup",
    scheduledAt: "2026-12-05T10:00:00Z",
    matchNumber: "17",
    venue: null,
    temperature: null,
    homeScore: null,
    guestScore: null,
    reviewVideoUrl: null,
  },
  teams: {
    home: { id: createId(3, 3), name: "Lions" },
    guest: { id: createId(3, 4), name: "Sharks" },
  },
  sport: { id: WATER_POLO_ID, name: "Water Polo", shortName: "WP" },
  sportConfiguration: {
    id: createId(3, 6),
    usesCleanTime: true,
    periodsCount: 2,
    periodDurationMinutes: 8,
    fieldSize: "30x20",
    rosterLimit: 15,
    lineupLimit: 13,
    activePlayersLimit: 7,
    fieldLength: 30,
    fieldWidth: 20,
    maxPersonalFouls: 3,
    playground: "Pool",
    shotMap: null,
  },
  homeLineup: createLineup("home"),
  guestLineup: createLineup("guest"),
  eventDefinitions: [
    {
      id: EVENT_DEFINITION_ID_BY_ACTION["Г"] ?? "",
      name: "Goal",
      shortName: "G",
      isPositive: true,
      isShot: true,
      score: 1,
      foulImpact: 0,
      penaltyDurationSeconds: null,
      isTeamEvent: false,
    },
  ],
  ...changes,
});

/** Rows of a flawless protocol; the home team (white caps) wins 2-1. */
export const PROTOCOL_ROWS: readonly ProtocolEventCells[] = [
  { periodNumber: 1, clock: "7:10", actionCode: "Г", capNumber: 2, capColor: "white", runningScore: "1-0" },
  { periodNumber: 1, clock: "5:42", actionCode: "В", capNumber: 3, capColor: "blue", runningScore: null },
  { periodNumber: 1, clock: "3:15", actionCode: "П", capNumber: 4, capColor: "white", runningScore: null },
  { periodNumber: 1, clock: "3:15", actionCode: "Г", capNumber: 2, capColor: "blue", runningScore: "1-1" },
  { periodNumber: 2, clock: "6:00", actionCode: "ТА", capNumber: null, capColor: "blue", runningScore: null },
  { periodNumber: 2, clock: "4:44", actionCode: "ЖК", capNumber: 5, capColor: "white", runningScore: null },
  { periodNumber: 2, clock: "2:20", actionCode: "ВЗ", capNumber: 3, capColor: "blue", runningScore: null },
  { periodNumber: 2, clock: "0:07", actionCode: "Г", capNumber: 2, capColor: "white", runningScore: "2-1" },
];

const createRosterEntry = (
  capNumber: number,
  changes: Partial<ProtocolRosterEntry> = {},
): ProtocolRosterEntry => ({
  capNumber,
  playerName: null,
  participated: true,
  foulMarks: [],
  goalsByPeriod: [0, 0],
  ...changes,
});

/** The flawless protocol with everything derived from its rows. */
export const createProtocol = (
  changes: Partial<ProtocolParseResponse> = {},
  snapshot = createSnapshot(),
): ProtocolParseResponse => {
  const protocol: ProtocolParseResponse = {
    matchId: MATCH_ID,
    header: {
      gameNumber: "17",
      whiteTeamName: null,
      blueTeamName: null,
      venue: null,
      date: null,
      time: null,
    },
    capColorMapping: {
      homeCapColor: "white",
      guestCapColor: "blue",
      source: "hint",
      confidence: 1,
    },
    scoreSummary: {
      white: { goalsByPeriod: [1, 1], shootoutGoals: null, totalGoals: 2, timeoutPeriods: [] },
      blue: { goalsByPeriod: [1, 0], shootoutGoals: null, totalGoals: 1, timeoutPeriods: [2] },
    },
    rosters: {
      white: {
        players: [
          createRosterEntry(2, { goalsByPeriod: [1, 1] }),
          createRosterEntry(4, { foulMarks: ["П"] }),
          createRosterEntry(5),
        ],
        totalGoalsByPeriod: [1, 1],
      },
      blue: {
        players: [
          createRosterEntry(2, { goalsByPeriod: [1, 0] }),
          createRosterEntry(3, { foulMarks: ["X", "ВЗ"] }),
        ],
        totalGoalsByPeriod: [1, 0],
      },
    },
    events: [],
    validation: { isValid: true, errorCount: 0, warningCount: 0, checksums: [], issues: [] },
    unplacedRosterHints: [],
    geminiUsage: {
      model: "gemini-test",
      usage: {
        callCount: 1,
        promptTokens: 11000,
        candidatesTokens: 1345,
        thoughtsTokens: null,
        cachedContentTokens: null,
        totalTokens: 12345,
      },
      estimatedCost: {
        currency: "USD",
        isEstimate: true,
        pricingConfigured: true,
        inputCostUsd: 0.01,
        outputCostUsd: 0.0023,
        totalCostUsd: 0.0123,
        note: null,
      },
    },
    ...changes,
  };
  return revalidateProtocol(
    protocol,
    changes.events ?? PROTOCOL_ROWS,
    snapshot,
  );
};

export const getRow = (
  protocol: ProtocolParseResponse,
  rowIndex: number,
): ParsedProtocolEvent => protocol.events[rowIndex];

export const createProbe = (
  changes: Partial<StudioClipProbe> = {},
): StudioClipProbe => ({
  durationSec: 545,
  width: 3840,
  height: 2160,
  fps: 59.94,
  hasAudio: true,
  codecName: "hevc",
  videoStreamIndex: 0,
  rotationDeg: 0,
  colorTransfer: null,
  ...changes,
});

export const getClipId = (
  periodNumber: number,
  orderInPeriod: number,
): string => createId(5, periodNumber * 10 + orderInPeriod);

export const createClip = (
  periodNumber: number,
  orderInPeriod: number,
  changes: Partial<StudioPeriodClip> = {},
): StudioPeriodClip => ({
  clipId: getClipId(periodNumber, orderInPeriod),
  periodNumber,
  orderInPeriod,
  localPath: String.raw`D:\Matches\P${periodNumber}-${orderInPeriod + 1}.MOV`,
  probe: null,
  ...changes,
});

const IDLE_JOB: StudioJobState = {
  status: "not_started",
  stage: null,
  progressPercent: 0,
  errorMessage: null,
  startedAt: null,
  completedAt: null,
};

export const createStitchState = (
  changes: Partial<StudioStitchState> = {},
): StudioStitchState => ({
  ...IDLE_JOB,
  reviewVideoFilename: null,
  reviewVideoProbe: null,
  segmentMap: null,
  isStale: false,
  ...changes,
});

/** State after a successful stitch of one clip. */
export const createStitchedState = (
  changes: Partial<StudioStitchState> = {},
): StudioStitchState =>
  createStitchState({
    status: "completed",
    progressPercent: 100,
    reviewVideoFilename: "review.mp4",
    reviewVideoProbe: createProbe({ width: 1920, height: 1080, codecName: "h264" }),
    segmentMap: {
      totalDurationSec: 545,
      reviewWidth: 1920,
      reviewHeight: 1080,
      reviewFps: 59.94,
      segments: [
        {
          segmentIndex: 0,
          clipId: getClipId(1, 0),
          periodNumber: 1,
          orderInPeriod: 0,
          sourcePath: String.raw`D:\Matches\P1-1.MOV`,
          sourceDurationSec: 545,
          sourceWidth: 3840,
          sourceHeight: 2160,
          sourceFps: 59.94,
          sourceVideoStreamIndex: 0,
          sourceColorTransfer: null,
          stitchedStartSec: 0,
          stitchedEndSec: 545,
          contentBoxNormalized: [0, 0, 1, 1],
        },
      ],
    },
    ...changes,
  });

export const createAnalysisState = (
  changes: Partial<StudioAnalysisState> = {},
): StudioAnalysisState => ({
  ...IDLE_JOB,
  hasDraft: false,
  isStale: false,
  ...changes,
});

export const createProject = (
  changes: Partial<StudioProject> = {},
): StudioProject => ({
  schemaVersion: "1.1",
  projectId: PROJECT_ID,
  matchId: MATCH_ID,
  createdAt: "2026-12-06T08:00:00Z",
  updatedAt: "2026-12-06T08:00:00Z",
  studioSnapshot: createSnapshot(),
  mode: "dual_team",
  singleTeamSide: null,
  periodClips: [createClip(1, 0)],
  protocol: null,
  goalkeepersByPeriod: {},
  homeCaptainLineupId: null,
  guestCaptainLineupId: null,
  presences: [],
  notes: null,
  stitchState: createStitchState(),
  analysisState: createAnalysisState(),
  ...changes,
});

export const createSummary = (
  changes: Partial<StudioProjectSummary> = {},
): StudioProjectSummary => ({
  projectId: PROJECT_ID,
  matchId: MATCH_ID,
  matchNumber: "17",
  tournamentName: "Sample Cup",
  scheduledAt: "2026-12-05T10:00:00Z",
  homeTeamId: createId(3, 3),
  homeTeamName: "Lions",
  guestTeamId: createId(3, 4),
  guestTeamName: "Sharks",
  mode: "dual_team",
  singleTeamSide: null,
  createdAt: "2026-12-06T08:00:00Z",
  updatedAt: "2026-12-06T08:00:00Z",
  clipCount: 3,
  hasProtocol: false,
  stitchStatus: "not_started",
  stitchProgressPercent: 0,
  totalDurationSec: null,
  isStale: false,
  analysisStatus: "not_started",
  analysisProgressPercent: 0,
  hasDraft: false,
  ...changes,
});

export const createHealth = (
  changes: Partial<StudioHealthResponse> = {},
): StudioHealthResponse => ({
  status: "ok",
  version: "0.1.0",
  detectorProvider: "roboflow",
  detectorModel: "test-model",
  capResolverProvider: "test-resolver",
  geminiConfigured: true,
  roboflowConfigured: true,
  ...changes,
});

/** What the job panels take from the open project; the actions succeed and do nothing. */
export const createJobControls = (
  changes: Partial<JobPanelProps["studio"]> = {},
): JobPanelProps["studio"] => ({
  isDirty: false,
  pendingAction: null,
  failure: null,
  startStitch: vi.fn().mockResolvedValue(undefined),
  cancelStitch: vi.fn().mockResolvedValue(undefined),
  startAnalysis: vi.fn().mockResolvedValue(undefined),
  cancelAnalysis: vi.fn().mockResolvedValue(undefined),
  ...changes,
});

/** Address of the review video in the tests. */
export const getTestVideoUrl = (token: string): string =>
  `http://127.0.0.1:8000/review-video?token=${token}`;

/** Address of the cap crops of an event in the tests. */
export const getTestCropSheetUrl = (
  eventId: string,
  token: string,
  retry = false,
): string =>
  `http://127.0.0.1:8000/${eventId}/crop-sheet?token=${token}&retry=${retry}`;

/** Answer of the engine to a request for a native crop of a 4K clip. */
export const createNativeCrop = (
  changes: Partial<StudioNativeCropResult> = {},
): StudioNativeCropResult => ({
  blob: new Blob(["native crop"], { type: "image/jpeg" }),
  mediaType: "image/jpeg",
  sourceOffsetSec: 12.5,
  periodNumber: 1,
  nativeCropRect: [768, 432, 768, 432],
  ...changes,
});

/** Engine client whose requests succeed with the fixtures above; there is no analysis draft. */
export const createEngineClientMock = (project = createProject()) =>
  ({
    getHealth: vi
      .fn<StudioEngineClient["getHealth"]>()
      .mockResolvedValue(createHealth()),
    listProjects: vi
      .fn<StudioEngineClient["listProjects"]>()
      .mockResolvedValue([]),
    createProject: vi
      .fn<StudioEngineClient["createProject"]>()
      .mockResolvedValue(project),
    getProject: vi
      .fn<StudioEngineClient["getProject"]>()
      .mockResolvedValue(project),
    updateProject: vi
      .fn<StudioEngineClient["updateProject"]>()
      .mockImplementation((_projectId, patch) =>
        Promise.resolve({ ...project, ...patch }),
      ),
    deleteProject: vi
      .fn<StudioEngineClient["deleteProject"]>()
      .mockResolvedValue(undefined),
    parseProtocol: vi
      .fn<StudioEngineClient["parseProtocol"]>()
      .mockResolvedValue(createProtocol()),
    startStitch: vi
      .fn<StudioEngineClient["startStitch"]>()
      .mockResolvedValue(project),
    cancelStitch: vi
      .fn<StudioEngineClient["cancelStitch"]>()
      .mockResolvedValue(undefined),
    startAnalysis: vi
      .fn<StudioEngineClient["startAnalysis"]>()
      .mockResolvedValue(project),
    cancelAnalysis: vi
      .fn<StudioEngineClient["cancelAnalysis"]>()
      .mockResolvedValue(undefined),
    createMediaToken: vi
      .fn<StudioEngineClient["createMediaToken"]>()
      .mockResolvedValue({
        token: "media-token",
        expiresAt: "2026-12-06T12:00:00Z",
      }),
    getDraft: vi
      .fn<StudioEngineClient["getDraft"]>()
      .mockRejectedValue(new Error("The project has no draft.")),
    reattribute: vi
      .fn<StudioEngineClient["reattribute"]>()
      .mockRejectedValue(new Error("The project has no draft.")),
    getReviewVideoUrl: vi
      .fn<StudioEngineClient["getReviewVideoUrl"]>()
      .mockImplementation((_projectId, token) => getTestVideoUrl(token)),
    getCropSheetUrl: vi
      .fn<StudioEngineClient["getCropSheetUrl"]>()
      .mockImplementation((_projectId, eventId, token, options) =>
        getTestCropSheetUrl(eventId, token, options?.retry),
      ),
    fetchNativeCrop: vi
      .fn<StudioEngineClient["fetchNativeCrop"]>()
      .mockResolvedValue(createNativeCrop()),
  }) satisfies StudioEngineClient;

export type EngineClientMock = ReturnType<typeof createEngineClientMock>;

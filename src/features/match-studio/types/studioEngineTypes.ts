import type { components } from "../../../api/types";

/**
 * Contracts of the local `video-analyzer` service (`/v1/studio/...`). Field names, enum values and
 * nullability mirror its camelCase Pydantic schemas one to one.
 */

/** Match snapshot of the .NET backend; the engine accepts it unchanged. */
export type MatchStudioSnapshotResponse =
  components["schemas"]["MatchStudioSnapshotResponse"];

// ------------------------------------------------------------------ snapshot stored by the engine

export type CapColor = "white" | "blue";
export type TeamSide = "home" | "guest";
export type GoalSide = "left" | "right";
/** Which team has the ball after an event, from the view of the team of the event. */
export type PossessionChange = "None" | "Gained" | "Lost";

export interface StudioMatchInfo {
  id: string;
  tournamentId: string;
  tournamentName: string;
  scheduledAt: string;
  matchNumber: string | null;
  venue: string | null;
  temperature: number | null;
  homeScore: number | null;
  guestScore: number | null;
  reviewVideoUrl: string | null;
}

export interface StudioTeam {
  id: string;
  name: string;
}

export interface StudioSport {
  id: string;
  name: string;
  shortName: string;
}

export interface StudioSportConfiguration {
  id: string;
  usesCleanTime: boolean;
  periodsCount: number;
  periodDurationMinutes: number;
  fieldSize: string;
  rosterLimit: number;
  lineupLimit: number;
  activePlayersLimit: number;
  fieldLength: number;
  fieldWidth: number;
  maxPersonalFouls: number | null;
  playground: string;
  shotMap: string | null;
}

export interface StudioLineupPlayer {
  id: string;
  playerRosterId: string;
  firstName: string;
  lastName: string;
  number: number;
  positionId: string;
  positionName: string;
  positionShortName: string;
  /** Missing in older projects; the engine then returns `null`. */
  isGoalkeeper?: boolean | null;
}

export interface StudioEventDefinition {
  id: string;
  name: string;
  shortName: string;
  isPositive: boolean;
  isShot: boolean;
  score: number;
  /** The .NET backend sends a number, the engine returns its name; the engine accepts both. */
  foulImpact: number | string;
  penaltyDurationSeconds: number | null;
  isTeamEvent: boolean;
  /** A name or, like the foul impact, its number; missing in older projects. */
  possessionChange?: PossessionChange | number;
  /** The score counts for the opponent, who has no event of its own; missing in older projects. */
  isOwnGoal?: boolean;
}

/**
 * Two events that describe one action from the view of both teams. The order does not tell which
 * team acted.
 */
export interface StudioEventDefinitionPair {
  firstEventDefinitionId: string;
  secondEventDefinitionId: string;
  /** Both happen at one place of the field, which is `(100 - x, 100 - y)` for the other team. */
  syncFieldMirrored: boolean;
  /** Both have the same place on the shot map. */
  syncShotLocation: boolean;
  /** Events without a link belong together if they are close in time. */
  inferByProximity: boolean;
}

export interface StudioSnapshot {
  match: StudioMatchInfo;
  teams: Record<TeamSide, StudioTeam>;
  sport: StudioSport;
  sportConfiguration: StudioSportConfiguration;
  homeLineup: StudioLineupPlayer[];
  guestLineup: StudioLineupPlayer[];
  eventDefinitions: StudioEventDefinition[];
  /** Missing in older projects. */
  eventDefinitionPairs?: StudioEventDefinitionPair[];
}

// ------------------------------------------------------------------ paper protocol

export type ProtocolActionCode =
  | "Г"
  | "В"
  | "ВЗ"
  | "БЗ"
  | "ЧК"
  | "П"
  | "НР"
  | "ТА"
  | "ЖК"
  | "UNKNOWN";

export type ProtocolFoulMark =
  | "X"
  | "П"
  | "CIRCLED_X"
  | "ВЗ"
  | "БЗ"
  | "ЧК"
  | "UNKNOWN";

export type ProtocolChecksumName =
  | "clock_monotonic"
  | "running_score_continuity"
  | "player_goal_tallies"
  | "player_foul_counts";

export type ProtocolIssueCode =
  | "CLOCK_PARSE_ERROR"
  | "CLOCK_OUT_OF_RANGE"
  | "CLOCK_NON_MONOTONIC"
  | "PERIOD_SEQUENCE_INVALID"
  | "RUNNING_SCORE_MISMATCH"
  | "MISSING_RUNNING_SCORE"
  | "PERIOD_SCORE_MISMATCH"
  | "FINAL_SCORE_MISMATCH"
  | "ROSTER_TOTAL_MISMATCH"
  | "SCORE_SUMMARY_INCOMPLETE"
  | "PLAYER_GOAL_TALLY_MISMATCH"
  | "PLAYER_FOUL_COUNT_MISMATCH"
  | "PLAYER_FOUL_TYPE_MISMATCH"
  | "FOULS_EXCEED_MAX"
  | "ACTION_AFTER_DISQUALIFICATION"
  | "DUPLICATE_ROSTER_CAP"
  | "NO_PROTOCOL_EVENTS"
  | "UNKNOWN_ACTION_CODE"
  | "CAP_COLOR_MISSING"
  | "CAP_NUMBER_MISSING"
  | "CAP_NOT_IN_LINEUP"
  | "PENALTY_WITHOUT_OUTCOME"
  | "ORPHAN_UNREALIZED_PENALTY"
  | "TIMEOUT_COUNT_MISMATCH"
  | "CAP_COLOR_MAPPING_UNCERTAIN";

export type IssueSeverity = "error" | "warning";
export type CapColorSource =
  | "hint"
  | "team_name_match"
  | "roster_name_match"
  | "default_home_white";
export type UnplacedFoulKind =
  | "exclusion"
  | "penalty"
  | "disqualification"
  | "foul";
export type ProtocolImageMimeType = "image/jpeg" | "image/png" | "image/webp";

export interface ProtocolParseRequest {
  studioSnapshot: StudioSnapshot;
  /** Raw base64 or a `data:image/...;base64,` URI. */
  imageBase64: string;
  imageMimeType: ProtocolImageMimeType;
  homeCapColorHint: CapColor | null;
}

export interface ProtocolHeader {
  gameNumber: string | null;
  whiteTeamName: string | null;
  blueTeamName: string | null;
  venue: string | null;
  date: string | null;
  time: string | null;
}

export interface ProtocolCapColorMapping {
  homeCapColor: CapColor;
  guestCapColor: CapColor;
  source: CapColorSource;
  confidence: number;
}

/** One team's row of the result table; unreadable or blank cells are `null`. */
export interface ProtocolTeamScoreSummary {
  goalsByPeriod: (number | null)[];
  shootoutGoals: number | null;
  totalGoals: number | null;
  timeoutPeriods: number[];
}

export type ProtocolScoreSummary = Record<CapColor, ProtocolTeamScoreSummary>;

export interface ProtocolRosterEntry {
  capNumber: number;
  playerName: string | null;
  participated: boolean | null;
  foulMarks: ProtocolFoulMark[];
  goalsByPeriod: (number | null)[];
}

export interface ProtocolTeamRosterSummary {
  players: ProtocolRosterEntry[];
  totalGoalsByPeriod: (number | null)[];
}

export type ProtocolRosterSummaries = Record<
  CapColor,
  ProtocolTeamRosterSummary
>;

/** Cells of a chronological row that a person can read on the sheet and correct. */
export interface ProtocolEventCells {
  periodNumber: number;
  clock: string | null;
  actionCode: ProtocolActionCode;
  capNumber: number | null;
  capColor: CapColor | null;
  runningScore: string | null;
}

/** One row of the chronological table with everything derived from its cells. */
export interface ParsedProtocolEvent extends ProtocolEventCells {
  rowIndex: number;
  clockSeconds: number | null;
  normalizedMatchTimeSec: number | null;
  suggestedActionCode: ProtocolActionCode | null;
  mappedEventDefinitionId: string | null;
  isTeamEvent: boolean;
  isDisqualification: boolean;
  teamSide: TeamSide | null;
  matchLineupId: string | null;
  whiteScore: number | null;
  blueScore: number | null;
  issueCodes: ProtocolIssueCode[];
  needsReview: boolean;
}

export interface ProtocolValidationIssue {
  code: ProtocolIssueCode;
  severity: IssueSeverity;
  message: string;
  /** `null` for structural checks and the team mapping. */
  checksum: ProtocolChecksumName | null;
  rowIndexes: number[];
  periodNumber: number | null;
  capColor: CapColor | null;
  capNumber: number | null;
}

export interface ProtocolChecksumResult {
  name: ProtocolChecksumName;
  passed: boolean;
  errorCount: number;
  warningCount: number;
}

export interface ProtocolValidationReport {
  isValid: boolean;
  errorCount: number;
  warningCount: number;
  checksums: ProtocolChecksumResult[];
  issues: ProtocolValidationIssue[];
}

export interface ProtocolUnplacedRosterHint {
  teamSide: TeamSide;
  capColor: CapColor;
  capNumber: number;
  matchLineupId: string | null;
  kind: UnplacedFoulKind;
  count: number;
  reason: string;
}

export interface GeminiTokenUsage {
  callCount: number;
  promptTokens: number | null;
  candidatesTokens: number | null;
  thoughtsTokens: number | null;
  cachedContentTokens: number | null;
  totalTokens: number | null;
}

export interface GeminiCostEstimate {
  currency: "USD";
  isEstimate: boolean;
  pricingConfigured: boolean;
  inputCostUsd: number | null;
  outputCostUsd: number | null;
  totalCostUsd: number | null;
  note: string | null;
}

export interface GeminiUsage {
  model: string | null;
  usage: GeminiTokenUsage;
  estimatedCost: GeminiCostEstimate | null;
}

export interface ProtocolParseResponse {
  matchId: string;
  header: ProtocolHeader;
  capColorMapping: ProtocolCapColorMapping;
  scoreSummary: ProtocolScoreSummary;
  rosters: ProtocolRosterSummaries;
  events: ParsedProtocolEvent[];
  validation: ProtocolValidationReport;
  unplacedRosterHints: ProtocolUnplacedRosterHint[];
  geminiUsage: GeminiUsage;
}

// ------------------------------------------------------------------ project

export type StudioProjectMode = "dual_team" | "single_team";
export type StudioJobStatus =
  | "not_started"
  | "queued"
  | "processing"
  | "completed"
  | "failed"
  | "cancelled";

export interface StudioClipProbe {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  codecName: string;
  videoStreamIndex: number | null;
  rotationDeg: number;
  colorTransfer: string | null;
}

export interface StudioPeriodClip {
  clipId: string;
  periodNumber: number;
  orderInPeriod: number;
  localPath: string;
  /** Measured by the stitcher; `null` until the clip has been stitched. */
  probe: StudioClipProbe | null;
}

export interface StudioPeriodGoalkeepers {
  homeGoalkeeperLineupId: string | null;
  guestGoalkeeperLineupId: string | null;
}

/** Goalkeepers who start each period, keyed by period number (`"1"`, `"2"`, ...). */
export type StudioGoalkeepersByPeriod = Record<string, StudioPeriodGoalkeepers>;

export interface StudioSegmentEntry {
  segmentIndex: number;
  clipId: string;
  periodNumber: number;
  orderInPeriod: number;
  sourcePath: string;
  sourceDurationSec: number;
  sourceWidth: number;
  sourceHeight: number;
  sourceFps: number;
  sourceVideoStreamIndex: number | null;
  sourceColorTransfer: string | null;
  stitchedStartSec: number;
  stitchedEndSec: number;
  contentBoxNormalized: [number, number, number, number];
}

export interface StudioSegmentMap {
  totalDurationSec: number;
  reviewWidth: number;
  reviewHeight: number;
  reviewFps: number;
  segments: StudioSegmentEntry[];
}

export interface StudioJobState {
  status: StudioJobStatus;
  stage: string | null;
  progressPercent: number;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

/** The video, probe and segment map always describe the last successful stitch. */
export interface StudioStitchState extends StudioJobState {
  reviewVideoFilename: string | null;
  reviewVideoProbe: StudioClipProbe | null;
  segmentMap: StudioSegmentMap | null;
  isStale: boolean;
}

export interface StudioAnalysisState extends StudioJobState {
  hasDraft: boolean;
  isStale: boolean;
}

/** Closed interval of one player in the water, in seconds of the review video. */
export interface StudioPresence {
  id: string;
  matchLineupId: string;
  periodNumber: number;
  timeInVideoSec: number;
  timeOutVideoSec: number;
  timeIn: string;
  timeOut: string;
  confidence: number;
  source: string;
}

export interface StudioProject {
  schemaVersion: "1.0" | "1.1";
  projectId: string;
  matchId: string;
  createdAt: string;
  updatedAt: string;
  studioSnapshot: StudioSnapshot;
  mode: StudioProjectMode;
  singleTeamSide: TeamSide | null;
  periodClips: StudioPeriodClip[];
  protocol: ProtocolParseResponse | null;
  goalkeepersByPeriod: StudioGoalkeepersByPeriod;
  homeCaptainLineupId: string | null;
  guestCaptainLineupId: string | null;
  presences: StudioPresence[];
  notes: string | null;
  stitchState: StudioStitchState;
  analysisState: StudioAnalysisState;
}

export interface StudioProjectSummary {
  projectId: string;
  matchId: string;
  matchNumber: string | null;
  tournamentName: string;
  scheduledAt: string;
  homeTeamId: string;
  homeTeamName: string;
  guestTeamId: string;
  guestTeamName: string;
  mode: StudioProjectMode;
  singleTeamSide: TeamSide | null;
  createdAt: string;
  updatedAt: string;
  clipCount: number;
  hasProtocol: boolean;
  stitchStatus: StudioJobStatus;
  stitchProgressPercent: number;
  totalDurationSec: number | null;
  isStale: boolean;
  analysisStatus: StudioJobStatus;
  analysisProgressPercent: number;
  hasDraft: boolean;
}

/** The engine rejects unknown fields and derives omitted ones from the snapshot. */
export interface StudioProjectCreateRequest {
  studioSnapshot: MatchStudioSnapshotResponse;
  mode?: StudioProjectMode;
  singleTeamSide?: TeamSide | null;
}

/** Only the fields present in the request change; `null` clears the nullable ones. */
export type StudioProjectPatchRequest = Partial<
  Pick<
    StudioProject,
    | "periodClips"
    | "protocol"
    | "goalkeepersByPeriod"
    | "homeCaptainLineupId"
    | "guestCaptainLineupId"
    | "mode"
    | "singleTeamSide"
    | "presences"
    | "notes"
  >
>;

export interface StudioAnalyzeRequest {
  skipPass2: boolean;
  homeCapColorHint: CapColor | null;
  period1HomeDefendedSide: GoalSide | null;
}

// ------------------------------------------------------------------ analysis draft

export type TimeAnchorType =
  | "PeriodStart"
  | "PeriodEnd"
  | "StoppageStart"
  | "StoppageEnd";

export type StoppageReason =
  | "goal"
  | "timeout"
  | "penalty"
  | "technical"
  | "period_end"
  | "exclusion"
  | "free_throw"
  | "corner_throw"
  | "goal_throw"
  | "other_whistle";

export type StudioEventSource = "visual" | "protocol" | "protocol_mirrored";
export type StudioCapColorSource = "protocol" | "hint" | "default_home_white";
export type OffCameraSubstitutionReason =
  | "ON_BENCH"
  | "EXCLUDED"
  | "DISQUALIFIED";
/** What in the video speaks for a substitution that nobody has entered. */
export type VisualSubstitutionHintReason = "VISUAL_CAP_ON_BENCH";

/** Possible player of an event whose cap could not be confirmed. */
export interface CandidateLineup {
  matchLineupId: string;
  capNumber: number;
  score: number;
  reason: string;
}

export interface VideoMetadata {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  /** Time of the first frame; every timestamp of the draft is counted from it. */
  videoStartUtc: string;
  videoStartUtcSource:
    | "provided"
    | "derived_safe_past"
    | "clamped_from_future";
}

export interface ModelMetadata {
  pass1VlmModel: string;
  detectorProvider: string;
  detectorModel: string;
  tracker: string;
  capResolver: string;
  pass2CapModel: string | null;
  verifierModel: string | null;
  verifierFastModel: string | null;
}

export interface StudioCapColors {
  homeCapColor: CapColor;
  guestCapColor: CapColor;
  source: StudioCapColorSource;
}

/** Border of a period or of a stoppage; it applies to both teams. */
export interface StudioDraftTimeAnchor {
  id: string;
  periodNumber: number;
  type: TimeAnchorType;
  videoTimeSec: number;
  timestamp: string;
  confidence: number;
  needsReview: boolean;
  evidence: string | null;
  stoppageReason: StoppageReason | null;
}

/** One event of one team; the same action of the other team is its mirrored event. */
export interface StudioDraftEvent {
  id: string;
  eventDefinitionId: string;
  promptCode: string;
  eventName: string;
  isPositive: boolean;
  isShot: boolean;
  periodNumber: number;
  /** `null` when the recording does not show the event. */
  videoTimeSec: number | null;
  /** Orders all events of the match, also those that the recording does not show. */
  eventTimestamp: string;
  isLeadToGoal: boolean;
  matchLineupId: string | null;
  resolvedCapNumber: number | null;
  candidateLineupIds: CandidateLineup[];
  actorBboxNormalized: number[] | null;
  poolZoneHint: string | null;
  eventConfidence: number;
  capConfidence: number | null;
  needsReview: boolean;
  reviewReasons: string[];
  locationX: number | null;
  locationY: number | null;
  shotLocationX: number | null;
  shotLocationY: number | null;
  teamSide: TeamSide;
  teamId: string;
  isTeamEvent: boolean;
  source: StudioEventSource;
  /** Elapsed clean seconds of the period, as far as the protocol tells them. */
  normalizedMatchTimeSec: number | null;
  isNormalizedTimeLocked: boolean;
  leadsToEventId: string | null;
  capColor: CapColor;
  mirroredEventId: string | null;
  protocolRowIndex: number | null;
  actionCode: ProtocolActionCode | null;
  hasCropSheet: boolean;
  hasRetryCropSheet: boolean;
}

/** Protocol event of a player who was not in the water; the camera missed a substitution. */
export interface OffCameraSubstitutionWarning {
  eventId: string;
  teamSide: TeamSide;
  matchLineupId: string;
  capNumber: number;
  periodNumber: number;
  videoTimeSec: number;
  actionCode: ProtocolActionCode;
  reason: OffCameraSubstitutionReason;
  message: string;
}

/**
 * The video clearly shows a player who was on the bench by the presences of the last attribution.
 * It is only a hint, which changes neither the event nor the presences.
 */
export interface VisualSubstitutionHint {
  eventId: string;
  teamSide: TeamSide;
  matchLineupId: string;
  capNumber: number;
  periodNumber: number;
  videoTimeSec: number;
  eventName: string;
  /** From 0 to 1; the engine leaves out doubtful readings. */
  capConfidence: number;
  reason: VisualSubstitutionHintReason;
  message: string;
}

/** Usage of one stage, in the same form as the usage of a protocol scan. */
export type GeminiStageUsageDiagnostics = GeminiUsage;

export interface GeminiUsageDiagnostics {
  pass1: GeminiStageUsageDiagnostics;
  verifier: GeminiStageUsageDiagnostics;
  pass2: GeminiStageUsageDiagnostics;
  total: GeminiTokenUsage;
  estimatedCost: GeminiCostEstimate | null;
}

export interface StudioDraftDiagnostics {
  pass1ChunksProcessed: number;
  /** Chunks left over from an analysis that had not finished; unknown in older drafts. */
  pass1CachedChunks?: number;
  pass1RawObservationCount: number;
  physicalEventCount: number;
  pass2WindowsProcessed: number;
  resolvedActorCount: number;
  unresolvedActorCount: number;
  protocolMatchedCount: number;
  protocolInterpolatedCount: number;
  protocolOutsideCoverageCount: number;
  /** Matched events that only a closer look at the video found; unknown in older drafts. */
  protocolRefinedCount?: number;
  protocolDroppedFalseGoals: number;
  protocolDroppedVisualEvents: number;
  prunedGoalStoppages: number;
  warnings: string[];
  /** Warnings of the last attribution; every re-attribution replaces them. */
  attributionWarnings: string[];
  timingsSec: Record<string, number>;
  geminiUsage: GeminiUsageDiagnostics;
  /** What `geminiUsage.pass2` adds up: the analysis and every paid rescan. */
  pass2Runs: GeminiStageUsageDiagnostics[];
}

export interface StudioAnalysisDraft {
  schemaVersion: "1.0";
  /** Identifies the analysis; every re-attribution of it increments `revision`. */
  draftId: string;
  revision: number;
  projectId: string;
  matchId: string;
  createdAt: string;
  updatedAt: string;
  mode: StudioProjectMode;
  singleTeamSide: TeamSide | null;
  homeTeamId: string;
  guestTeamId: string;
  capColors: StudioCapColors;
  videoMetadata: VideoMetadata;
  modelMetadata: ModelMetadata;
  events: StudioDraftEvent[];
  timeAnchors: StudioDraftTimeAnchor[];
  offCameraSubstitutionWarnings: OffCameraSubstitutionWarning[];
  /** Missing in the drafts of older engines. */
  visualSubstitutionHints?: VisualSubstitutionHint[];
  unplacedRosterHints: ProtocolUnplacedRosterHint[];
  diagnostics: StudioDraftDiagnostics;
}

/** The engine first saves the project fields of the request and then attributes all events. */
export interface StudioReattributeRequest
  extends Partial<
    Pick<
      StudioProject,
      | "presences"
      | "goalkeepersByPeriod"
      | "homeCaptainLineupId"
      | "guestCaptainLineupId"
    >
  > {
  /** Reads the saved crops of unresolved events again with Gemini, which costs money. */
  rescanUnresolvedCrops: boolean;
}

// ------------------------------------------------------------------ native crops

/** Part of the frame of the review video, relative to its width and height. */
export interface NormalizedBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Region of the source clip behind one frame of the review video. */
export interface StudioNativeCropRequest extends NormalizedBox {
  videoTimeSec: number;
  /** Longest side of the image in pixels; a larger region is scaled down. */
  maxOutputSize?: number;
  format?: "jpeg" | "png";
  quality?: number;
}

/** Details that the engine sends as headers are `null` when it does not tell them. */
export interface StudioNativeCropResult {
  blob: Blob;
  mediaType: string;
  /** Position of the frame in its source clip. */
  sourceOffsetSec: number | null;
  periodNumber: number | null;
  /** Left, top, width and height in native pixels. */
  nativeCropRect: readonly number[] | null;
}

// ------------------------------------------------------------------ service

export interface StudioMediaToken {
  token: string;
  expiresAt: string;
}

export interface StudioHealthResponse {
  status: string;
  version: string;
  detectorProvider: string;
  detectorModel: string;
  capResolverProvider: string;
  geminiConfigured: boolean;
  roboflowConfigured: boolean;
}

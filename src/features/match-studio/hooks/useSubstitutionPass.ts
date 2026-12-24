import { useMemo } from "react";
import type {
  OffCameraSubstitutionWarning,
  StudioAnalysisDraft,
  StudioProject,
} from "../types/studioEngineTypes";
import {
  findDeadInterval,
  getDeadIntervals,
  getRestartTargets,
  type DeadInterval,
  type JumpTarget,
} from "../utils/deadTimeSkipUtils";
import type { StudioProjectEdits } from "../utils/projectEditUtils";
import {
  createMatchRecord,
  findSubstitutionWarnings,
  indexPresences,
  mergeSubstitutionWarnings,
} from "../utils/rosterStatusUtils";
import {
  createTeamBoard,
  getBoardSides,
  type TeamBoard,
} from "../utils/teamBoardUtils";
import {
  findPeriodAt,
  getPeriodBounds,
  type PeriodBounds,
} from "../utils/videoTimeUtils";
import { useStudioPlayback, type StudioPlayback } from "./useStudioPlayback";
import {
  useSubstitutionEditor,
  type SubstitutionEditor,
} from "./useSubstitutionEditor";

export interface UseSubstitutionPassResult {
  periods: PeriodBounds[];
  /** Period that the video shows; `undefined` if the draft knows none. */
  period: PeriodBounds | undefined;
  /** Dead time that the video shows right now. */
  deadInterval: DeadInterval | null;
  restarts: JumpTarget[];
  boards: TeamBoard[];
  warnings: OffCameraSubstitutionWarning[];
  playback: StudioPlayback;
  editor: SubstitutionEditor;
}

/** Derives the substitution step from the project, the draft and the position of the video. */
export function useSubstitutionPass(
  project: StudioProject,
  draft: StudioAnalysisDraft,
  onEdit: (changes: StudioProjectEdits) => void,
): UseSubstitutionPassResult {
  const { studioSnapshot: snapshot, presences } = project;
  const { segmentMap } = project.stitchState;
  const { timeAnchors, videoMetadata } = draft;

  const periods = useMemo(
    () => getPeriodBounds(timeAnchors, segmentMap, videoMetadata.durationSec),
    [timeAnchors, segmentMap, videoMetadata.durationSec],
  );
  const deadIntervals = useMemo(
    () => getDeadIntervals(timeAnchors, periods),
    [timeAnchors, periods],
  );
  const restarts = useMemo(() => getRestartTargets(timeAnchors), [timeAnchors]);
  const record = useMemo(
    () => createMatchRecord(snapshot, draft),
    [snapshot, draft],
  );
  const presenceIndex = useMemo(
    () => indexPresences(presences, snapshot),
    [presences, snapshot],
  );
  const warnings = useMemo(
    () =>
      mergeSubstitutionWarnings(
        findSubstitutionWarnings(snapshot, draft, record, presenceIndex),
        draft,
        presenceIndex,
      ),
    [snapshot, draft, record, presenceIndex],
  );

  const playback = useStudioPlayback(deadIntervals);
  const { currentSec, readTimeSec } = playback;
  const editor = useSubstitutionEditor(presences, onEdit, readTimeSec);
  const period = findPeriodAt(periods, currentSec);
  const source = { project, draft, record, presenceIndex };
  const sides = getBoardSides(project);

  return {
    periods,
    period,
    deadInterval: findDeadInterval(deadIntervals, currentSec),
    restarts,
    boards: period
      ? sides.map((side) => createTeamBoard(source, side, period, currentSec))
      : [],
    // A draft from before the project was limited to one team also knows the other one.
    warnings: warnings.filter(({ teamSide }) => sides.includes(teamSide)),
    playback,
    editor,
  };
}

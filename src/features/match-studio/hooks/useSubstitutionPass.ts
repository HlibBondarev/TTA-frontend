import { useMemo } from "react";
import type {
  OffCameraSubstitutionWarning,
  StudioAnalysisDraft,
  StudioProject,
} from "../types/studioEngineTypes";
import {
  findDeadInterval,
  getRestartTargets,
  type DeadInterval,
  type JumpTarget,
} from "../utils/deadTimeSkipUtils";
import type { StudioProjectEdits } from "../utils/projectEditUtils";
import { createTeamBoard, type TeamBoard } from "../utils/teamBoardUtils";
import { findPeriodAt, type PeriodBounds } from "../utils/videoTimeUtils";
import { useMatchTimeline } from "./useMatchTimeline";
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
  const { timeAnchors } = draft;
  const { sides, periods, deadIntervals, source, warnings } = useMatchTimeline(
    project,
    draft,
  );
  const restarts = useMemo(() => getRestartTargets(timeAnchors), [timeAnchors]);

  const playback = useStudioPlayback(deadIntervals);
  const { currentSec, readTimeSec } = playback;
  const editor = useSubstitutionEditor(project.presences, onEdit, readTimeSec);
  const period = findPeriodAt(periods, currentSec);

  return {
    periods,
    period,
    deadInterval: findDeadInterval(deadIntervals, currentSec),
    restarts,
    boards: period
      ? sides.map((side) => createTeamBoard(source, side, period, currentSec))
      : [],
    warnings,
    playback,
    editor,
  };
}

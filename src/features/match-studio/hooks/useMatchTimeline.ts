import { useMemo } from "react";
import type {
  OffCameraSubstitutionWarning,
  StudioAnalysisDraft,
  StudioProject,
  TeamSide,
  VisualSubstitutionHint,
} from "../types/studioEngineTypes";
import { getDeadIntervals, type DeadInterval } from "../utils/deadTimeSkipUtils";
import {
  createMatchRecord,
  findCurrentVisualHints,
  findSubstitutionWarnings,
  indexPresences,
  mergeSubstitutionWarnings,
} from "../utils/rosterStatusUtils";
import { getBoardSides, type RosterSource } from "../utils/teamBoardUtils";
import { getPeriodBounds, type PeriodBounds } from "../utils/videoTimeUtils";

export interface MatchTimeline {
  /** Teams that the project covers. */
  sides: readonly TeamSide[];
  periods: PeriodBounds[];
  deadIntervals: DeadInterval[];
  /** Everything that decides who can take part in the play at a moment. */
  source: RosterSource;
  /** Protocol events whose player was not in the water. */
  warnings: OffCameraSubstitutionWarning[];
  /** Players seen in the video who are on the bench by the entered presences. */
  visualHints: VisualSubstitutionHint[];
}

/** Derives the course of the match from a draft and the players who were entered for it. */
export function useMatchTimeline(
  project: StudioProject,
  draft: StudioAnalysisDraft,
): MatchTimeline {
  const { studioSnapshot: snapshot, presences } = project;
  const { segmentMap } = project.stitchState;
  const { timeAnchors, videoMetadata, visualSubstitutionHints } = draft;
  const { mode, singleTeamSide } = project;

  const periods = useMemo(
    () => getPeriodBounds(timeAnchors, segmentMap, videoMetadata.durationSec),
    [timeAnchors, segmentMap, videoMetadata.durationSec],
  );
  const deadIntervals = useMemo(
    () => getDeadIntervals(timeAnchors, periods),
    [timeAnchors, periods],
  );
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
  const sides = useMemo(
    () => getBoardSides({ mode, singleTeamSide }),
    [mode, singleTeamSide],
  );
  const visualHints = useMemo(
    () =>
      findCurrentVisualHints(
        visualSubstitutionHints ?? [],
        record,
        presenceIndex,
      ).filter(({ teamSide }) => sides.includes(teamSide)),
    [visualSubstitutionHints, record, presenceIndex, sides],
  );

  return {
    sides,
    periods,
    deadIntervals,
    source: { project, draft, record, presenceIndex },
    // A draft from before the project was limited to one team also knows the other one.
    warnings: warnings.filter(({ teamSide }) => sides.includes(teamSide)),
    visualHints,
  };
}

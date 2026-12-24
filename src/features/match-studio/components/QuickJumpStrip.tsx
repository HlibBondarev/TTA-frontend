import React from "react";
import type { OffCameraSubstitutionWarning } from "../types/studioEngineTypes";
import {
  findNeighborWarning,
  getWarningSeekSec,
  type JumpTarget,
} from "../utils/deadTimeSkipUtils";
import { formatDuration } from "../utils/studioFormatUtils";
import type { PeriodBounds } from "../utils/videoTimeUtils";
import { PeriodSelector } from "./PeriodSelector";
import { StudioButton } from "./StudioControls";

export interface QuickJumpStripProps {
  periods: readonly PeriodBounds[];
  period: PeriodBounds;
  /** Restarts after goals and timeouts of all periods. */
  restarts: readonly JumpTarget[];
  warnings: readonly OffCameraSubstitutionWarning[];
  currentSec: number;
  onSeek: (timeSec: number) => void;
}

/** Jumps to the moments at which teams usually change players, and to the warnings. */
export const QuickJumpStrip: React.FC<QuickJumpStripProps> = ({
  periods,
  period,
  restarts,
  warnings,
  currentSec,
  onSeek,
}) => {
  const { periodNumber } = period;
  const previous = findNeighborWarning(warnings, currentSec, "previous");
  const next = findNeighborWarning(warnings, currentSec, "next");
  const seekWarning = (warning: OffCameraSubstitutionWarning | undefined) => {
    if (warning) onSeek(getWarningSeekSec(warning));
  };
  return (
    <section
      aria-label="Quick jumps"
      className="flex flex-wrap items-center gap-x-4 gap-y-2"
    >
      <PeriodSelector
        label="Period of the video"
        periods={periods}
        period={period}
        onSeek={onSeek}
      />
      <fieldset className="flex flex-wrap gap-1">
        <legend className="sr-only">
          {`Restarts after goals and timeouts in P${periodNumber}`}
        </legend>
        {restarts
          .filter((restart) => restart.periodNumber === periodNumber)
          .map(({ id, label, timeSec }) => (
            <StudioButton
              key={id}
              title="Jumps to 3 seconds before the restart"
              onClick={() => onSeek(timeSec)}
            >
              {`${label} ${formatDuration(timeSec)}`}
            </StudioButton>
          ))}
      </fieldset>
      <div className="flex gap-1">
        <StudioButton
          disabled={!previous}
          onClick={() => seekWarning(previous)}
        >
          ← Previous Warning
        </StudioButton>
        <StudioButton disabled={!next} onClick={() => seekWarning(next)}>
          Next Warning →
        </StudioButton>
      </div>
    </section>
  );
};

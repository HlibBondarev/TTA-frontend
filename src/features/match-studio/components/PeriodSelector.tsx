import React from "react";
import { getPeriodTargets, type JumpTarget } from "../utils/deadTimeSkipUtils";
import type { PeriodBounds } from "../utils/videoTimeUtils";
import { StudioButton } from "./StudioControls";

export interface PeriodSelectorProps {
  /** Tells several selectors apart, e.g. `Period of the Lions`. */
  label: string;
  periods: readonly PeriodBounds[];
  /** Period that the video shows. */
  period: PeriodBounds;
  onSeek: (timeSec: number) => void;
}

/** Shows the period of the video; choosing another one moves the video to its start. */
export const PeriodSelector: React.FC<PeriodSelectorProps> = ({
  label,
  periods,
  period,
  onSeek,
}) => (
  <fieldset className="flex gap-1">
    <legend className="sr-only">{label}</legend>
    {getPeriodTargets(periods).map((target: JumpTarget) => {
      const isShown = target.periodNumber === period.periodNumber;
      return (
        <StudioButton
          key={target.id}
          variant={isShown ? "primary" : "secondary"}
          title={target.title}
          aria-pressed={isShown}
          onClick={() => onSeek(target.timeSec)}
        >
          {target.label}
        </StudioButton>
      );
    })}
  </fieldset>
);

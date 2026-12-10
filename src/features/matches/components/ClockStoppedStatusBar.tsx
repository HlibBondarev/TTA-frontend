import React from "react";
import { useStoppageElapsedSeconds } from "../hooks/useStoppageElapsedSeconds";
import { formatElapsedStoppage } from "../utils/stoppageTimeUtils";

export interface ClockStoppedStatusBarProps {
  isClockStopped: boolean;
  stoppageStartedAt: string | null;
  isResumeDisabled: boolean;
  onResume: () => void;
}

/**
 * Pinned amber status bar shown while the game clock is stopped. It reminds the
 * analyst that events are recorded at stoppage time and offers a quick resume.
 * The live duration ticks only inside this component, so the rest of the
 * console does not re-render every second.
 */
export const ClockStoppedStatusBar: React.FC<ClockStoppedStatusBarProps> = ({
  isClockStopped,
  stoppageStartedAt,
  isResumeDisabled,
  onResume,
}) => {
  const elapsedSeconds = useStoppageElapsedSeconds(
    isClockStopped,
    stoppageStartedAt,
  );

  if (!isClockStopped) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="mx-2 mb-2 flex items-center justify-between gap-2 rounded-lg border border-amber-500/70 bg-amber-950/60 px-2 py-1.5"
    >
      <div className="flex min-w-0 flex-col">
        <p className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-amber-300">
          <span
            aria-hidden="true"
            className="h-2 w-2 shrink-0 rounded-full bg-amber-400 animate-pulse"
          />
          <span>Clock Stopped</span>
          <span role="timer" className="font-mono text-sm text-amber-100">
            {formatElapsedStoppage(elapsedSeconds)}
          </span>
        </p>
        <p className="text-[10px] font-medium text-amber-200/80">
          Recording at stoppage time
        </p>
      </div>
      <button
        type="button"
        onClick={onResume}
        disabled={isResumeDisabled}
        className="shrink-0 min-h-11 rounded-md bg-amber-500 px-3 text-xs font-black uppercase text-gray-950 hover:bg-amber-400 disabled:cursor-not-allowed disabled:bg-gray-700 disabled:text-gray-400"
      >
        Resume Clock
      </button>
    </div>
  );
};

import { useEffect, useState } from "react";
import {
  calculateElapsedSecondsSince,
  parseStoppageStartMs,
} from "../utils/stoppageTimeUtils";

export const STOPPAGE_TICK_INTERVAL_MS = 1000;

interface StoppageClockTick {
  /** Wall-clock time of the latest tick (or of the first render). */
  nowMs: number;
  /** Moment the clock was observed as stopped, used when no valid start timestamp is known. */
  fallbackStartedAtMs: number | null;
}

const createInitialTick = (): StoppageClockTick => ({
  nowMs: Date.now(),
  fallbackStartedAtMs: null,
});

/**
 * Returns whole seconds elapsed in the active stoppage, refreshed every second.
 *
 * While the clock runs it returns 0 and registers no timer. While the clock is
 * stopped it measures from `stoppageStartedAt`, or from the moment the clock was
 * observed as stopped when that timestamp is missing or invalid.
 */
export const useStoppageElapsedSeconds = (
  isClockStopped: boolean,
  stoppageStartedAt: string | null | undefined,
): number => {
  const [tick, setTick] = useState<StoppageClockTick>(createInitialTick);
  const [prevIsClockStopped, setPrevIsClockStopped] = useState(isClockStopped);

  if (prevIsClockStopped !== isClockStopped) {
    setPrevIsClockStopped(isClockStopped);
    setTick((prev) => ({ nowMs: prev.nowMs, fallbackStartedAtMs: null }));
  }

  useEffect(() => {
    if (!isClockStopped) return undefined;

    const fallbackStartedAtMs = Date.now();
    const intervalId = setInterval(() => {
      setTick({ nowMs: Date.now(), fallbackStartedAtMs });
    }, STOPPAGE_TICK_INTERVAL_MS);

    return () => clearInterval(intervalId);
  }, [isClockStopped]);

  if (!isClockStopped) return 0;

  const startedAtMs =
    parseStoppageStartMs(stoppageStartedAt) ?? tick.fallbackStartedAtMs;
  if (startedAtMs === null) return 0;

  return calculateElapsedSecondsSince(startedAtMs, tick.nowMs);
};

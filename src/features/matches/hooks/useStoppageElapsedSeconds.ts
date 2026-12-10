import { useState, useSyncExternalStore } from "react";
import {
  calculateElapsedSecondsSince,
  parseStoppageStartMs,
} from "../utils/stoppageTimeUtils";

export const STOPPAGE_TICK_INTERVAL_MS = 1000;

interface StoppageClockSnapshot {
  /** Moment the clock was first observed as stopped; the fallback stoppage start. */
  readonly observedSinceMs: number;
  /** Wall-clock time of the latest observation. */
  readonly nowMs: number;
}

interface StoppageClock {
  subscribe: (onStoreChange: () => void) => () => void;
  getSnapshot: () => StoppageClockSnapshot;
}

/**
 * Creates a wall-clock store for a single stoppage. The first snapshot read
 * captures the current time, so the render that observes the stoppage
 * already measures from "now". Subscribing ticks the snapshot every second.
 */
const createStoppageClock = (): StoppageClock => {
  let snapshot: StoppageClockSnapshot | null = null;

  const getSnapshot = (): StoppageClockSnapshot => {
    if (snapshot === null) {
      const nowMs = Date.now();
      snapshot = { observedSinceMs: nowMs, nowMs };
    }
    return snapshot;
  };

  const subscribe = (onStoreChange: () => void): (() => void) => {
    const intervalId = setInterval(() => {
      snapshot = {
        observedSinceMs: getSnapshot().observedSinceMs,
        nowMs: Date.now(),
      };
      onStoreChange();
    }, STOPPAGE_TICK_INTERVAL_MS);
    return () => clearInterval(intervalId);
  };

  return { subscribe, getSnapshot };
};

const subscribeWhileRunning = (): (() => void) => () => {};
const getRunningSnapshot = (): null => null;

/**
 * Returns whole seconds elapsed in the active stoppage, refreshed every second.
 *
 * While the clock runs it returns 0 and registers no timer. While the clock is
 * stopped it measures from `stoppageStartedAt`, or from the moment the clock was
 * observed as stopped when that timestamp is missing or invalid. Every
 * running-to-stopped transition starts a fresh clock, so the first value
 * reflects the transition time instead of an earlier observation.
 */
export const useStoppageElapsedSeconds = (
  isClockStopped: boolean,
  stoppageStartedAt: string | null | undefined,
): number => {
  const [clock, setClock] = useState<StoppageClock | null>(() =>
    isClockStopped ? createStoppageClock() : null,
  );
  const [prevIsClockStopped, setPrevIsClockStopped] = useState(isClockStopped);

  if (prevIsClockStopped !== isClockStopped) {
    setPrevIsClockStopped(isClockStopped);
    setClock(isClockStopped ? createStoppageClock() : null);
  }

  const snapshot = useSyncExternalStore(
    clock?.subscribe ?? subscribeWhileRunning,
    clock?.getSnapshot ?? getRunningSnapshot,
  );

  if (!isClockStopped || snapshot === null) return 0;

  const startedAtMs =
    parseStoppageStartMs(stoppageStartedAt) ?? snapshot.observedSinceMs;
  return calculateElapsedSecondsSince(startedAtMs, snapshot.nowMs);
};

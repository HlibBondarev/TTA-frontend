import { useCallback, useEffect, useRef } from "react";

const AUTO_DISMISS_MS = 3500;

export interface AutoDismiss {
  /** Keeps the selection until `resume` or `reset`. */
  pause: () => void;
  /** Gives a paused selection its full time again. */
  resume: () => void;
  /** Forgets the timer and the pause, because the selection changes. */
  reset: () => void;
}

/**
 * Dismisses the selected event of a map after a while.
 *
 * @param selectedEventId - Event that is selected, or `null`.
 * @param onDismiss - Clears the selection. It has to be stable, because a new one restarts the timer.
 */
export function useAutoDismiss(
  selectedEventId: string | null,
  onDismiss: () => void,
): AutoDismiss {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isPausedRef = useRef(false);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const schedule = useCallback(() => {
    clearTimer();
    if (!selectedEventId || isPausedRef.current) return;

    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      onDismiss();
    }, AUTO_DISMISS_MS);
  }, [selectedEventId, onDismiss, clearTimer]);

  const pause = useCallback(() => {
    isPausedRef.current = true;
    clearTimer();
  }, [clearTimer]);

  const resume = useCallback(() => {
    if (!isPausedRef.current) return;
    isPausedRef.current = false;
    schedule();
  }, [schedule]);

  const reset = useCallback(() => {
    isPausedRef.current = false;
    clearTimer();
  }, [clearTimer]);

  useEffect(() => {
    if (!selectedEventId) {
      reset();
      return;
    }
    schedule();
    return clearTimer;
  }, [selectedEventId, schedule, clearTimer, reset]);

  return { pause, resume, reset };
}

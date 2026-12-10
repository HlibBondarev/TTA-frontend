const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;

const padTimeUnit = (value: number): string => String(value).padStart(2, "0");

/**
 * Parses an ISO stoppage start timestamp into epoch milliseconds.
 * Returns null for missing or unparseable values.
 */
export const parseStoppageStartMs = (
  startedAt: string | null | undefined,
): number | null => {
  if (!startedAt) return null;
  const startedAtMs = Date.parse(startedAt);
  return Number.isFinite(startedAtMs) ? startedAtMs : null;
};

/**
 * Returns whole elapsed seconds between two epoch millisecond values.
 * A start in the future or a non-finite difference clamps to 0.
 */
export const calculateElapsedSecondsSince = (
  startedAtMs: number,
  nowMs: number,
): number => {
  const elapsedMs = nowMs - startedAtMs;
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return 0;
  return Math.floor(elapsedMs / MS_PER_SECOND);
};

/**
 * Returns whole seconds elapsed since the stoppage started.
 * Missing, invalid or future timestamps clamp to 0.
 */
export const calculateElapsedStoppageSeconds = (
  startedAt: string | null | undefined,
  nowMs: number = Date.now(),
): number => {
  const startedAtMs = parseStoppageStartMs(startedAt);
  if (startedAtMs === null) return 0;
  return calculateElapsedSecondsSince(startedAtMs, nowMs);
};

/**
 * Formats a stoppage duration as zero-padded `MM:SS` (e.g. `00:14`, `65:00`).
 * Negative, fractional or non-finite inputs are normalized to whole non-negative seconds.
 */
export const formatElapsedStoppage = (totalSeconds: number): string => {
  const safeSeconds =
    Number.isFinite(totalSeconds) && totalSeconds > 0
      ? Math.floor(totalSeconds)
      : 0;
  const minutes = Math.floor(safeSeconds / SECONDS_PER_MINUTE);
  const seconds = safeSeconds % SECONDS_PER_MINUTE;
  return `${padTimeUnit(minutes)}:${padTimeUnit(seconds)}`;
};

const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

/** `[d.]hh:mm:ss[.fffffff]`, as .NET writes a `TimeSpan`, or only `mm:ss`. */
const TIME_SPAN_PATTERN =
  /^(?:(?:(\d{1,8})\.)?(\d{1,2}):)?(\d{1,3}):(\d{1,2})(?:\.\d{1,9})?$/;

const pad = (value: number): string => String(value).padStart(2, "0");

/**
 * Formats the clean time of an event without fractions, e.g. `03:31` or `01:05:12`.
 *
 * Hours are only shown when there are any. The fraction is cut off and never rounded up, because
 * the event would otherwise seem to happen after the end of its period.
 *
 * @param timeSpan - Time in the format of a .NET `TimeSpan`. Any other text is returned as it is.
 */
export const formatCleanMatchTime = (timeSpan: string): string => {
  const text = timeSpan.trim();
  const match = TIME_SPAN_PATTERN.exec(text);
  if (!match) return text;
  const [days, hours, minutes, seconds] = match
    .slice(1)
    .map((part: string | undefined) => Number(part ?? 0));
  const totalHours =
    days * HOURS_PER_DAY + hours + Math.floor(minutes / MINUTES_PER_HOUR);
  const clock = `${pad(minutes % MINUTES_PER_HOUR)}:${pad(seconds)}`;
  return totalHours > 0 ? `${pad(totalHours)}:${clock}` : clock;
};

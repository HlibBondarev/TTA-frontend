import type { GameEventResponse } from "../../../services/reportService";
import { formatCleanMatchTime } from "../../../utils/matchTimeUtils";
import { getClipStartSec, isValidVideoTimeSec } from "./videoClipUrlUtils";

/** An event of a report together with its moment in the review video. */
export interface VideoClip {
  eventName: string;
  isPositive: boolean;
  /** E.g. `#7 Forward`; `null` for an event without a known player. */
  playerLabel: string | null;
  periodNumber: number | null;
  /** Clean match time without fractions; `null` if it is not known. */
  matchTime: string | null;
  videoTimeSec: number;
}

export type PlayVideoHandler = (clip: VideoClip) => void;

/** What the events of all reports have in common. */
type ReportEvent = Pick<
  GameEventResponse,
  | "eventName"
  | "isPositive"
  | "periodNumber"
  | "normalizedMatchTime"
  | "videoTimeSec"
>;

interface ReportPlayer {
  number?: number | null;
  name?: string | null;
}

const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;

const formatPlayerLabel = ({ number, name }: ReportPlayer): string | null => {
  const parts = [number == null ? "" : `#${number}`, name?.trim() ?? ""];
  return parts.filter(Boolean).join(" ") || null;
};

/** Returns the clip of an event, or `null` if the review video does not show the event. */
export const toVideoClip = (
  event: ReportEvent,
  player: ReportPlayer,
): VideoClip | null => {
  const { videoTimeSec, normalizedMatchTime } = event;
  if (!isValidVideoTimeSec(videoTimeSec)) return null;
  return {
    eventName: event.eventName || "Event",
    isPositive: event.isPositive === true,
    playerLabel: formatPlayerLabel(player),
    periodNumber: event.periodNumber ?? null,
    matchTime: normalizedMatchTime
      ? formatCleanMatchTime(normalizedMatchTime)
      : null,
    videoTimeSec,
  };
};

const pad = (value: number): string => String(value).padStart(2, "0");

/** Formats a video time without fractions, e.g. `02:01` or `1:02:01`. */
export const formatClipTime = (timeSec: number): string => {
  const totalSeconds = Math.floor(Math.max(0, timeSec));
  const totalMinutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE);
  const hours = Math.floor(totalMinutes / MINUTES_PER_HOUR);
  const clock = `${pad(totalMinutes % MINUTES_PER_HOUR)}:${pad(totalSeconds % SECONDS_PER_MINUTE)}`;
  return hours > 0 ? `${hours}:${clock}` : clock;
};

/** Says where a clip starts, e.g. `Starts at 02:01 · 2s before event`. */
export const describeClipStart = (videoTimeSec: number): string => {
  const startSec = getClipStartSec(videoTimeSec);
  // An event right after the start of the video leaves less time before it.
  const leadInSec = Math.round(videoTimeSec - startSec);
  const lead = leadInSec > 0 ? `${leadInSec}s before event` : "at the event";
  return `Starts at ${formatClipTime(startSec)} · ${lead}`;
};

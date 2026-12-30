import { normalizeEngineUrl } from "../../match-studio/utils/studioConnectionStorage";

/** Where the clip of an event starts and which player can show the review video of a match. */

/** A clip starts this long before its event, so that it can be seen coming. */
export const CLIP_LEAD_IN_SEC = 2;

export type ReviewVideoSource =
  | { kind: "youtube"; videoId: string }
  /** Project of a local Match Studio engine; the video needs a media token of that engine. */
  | { kind: "studio_engine"; engineBaseUrl: string; projectId: string }
  | { kind: "direct"; url: string };

export type StudioEngineSource = Extract<
  ReviewVideoSource,
  { kind: "studio_engine" }
>;

const UUID = "[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}";
const PROJECT_ID_PATTERN = new RegExp(`^${UUID}$`);
const ENGINE_PATH_PATTERN = new RegExp(
  `/v1/studio/projects/(${UUID})/review-video/?$`,
);

const YOUTUBE_HOSTS: ReadonlySet<string> = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);
const YOUTUBE_SHORT_HOSTS: ReadonlySet<string> = new Set([
  "youtu.be",
  "www.youtu.be",
]);
/** Paths that are followed by the id of a video. */
const YOUTUBE_VIDEO_PATHS: ReadonlySet<string> = new Set([
  "embed",
  "shorts",
  "live",
]);
const YOUTUBE_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
/** Embeds of playlists and channels, whose names look like the id of a video. */
const YOUTUBE_RESERVED_IDS: ReadonlySet<string> = new Set([
  "videoseries",
  "live_stream",
]);

export const isValidVideoTimeSec = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

export const getClipStartSec = (videoTimeSec: number): number =>
  Math.max(0, videoTimeSec - CLIP_LEAD_IN_SEC);

/**
 * Builds the address of a stitched review video, which holds neither a media token nor an API key.
 * Returns `null` unless the engine address is safe and the project id is a UUID.
 */
export const buildStudioReviewVideoUrl = (
  baseUrl: string,
  projectId: string,
): string | null => {
  const engineBaseUrl = normalizeEngineUrl(baseUrl);
  if (engineBaseUrl === null || !PROJECT_ID_PATTERN.test(projectId)) {
    return null;
  }
  return `${engineBaseUrl}/v1/studio/projects/${projectId.toLowerCase()}/review-video`;
};

/** Privacy-enhanced player that starts at a moment of the video. */
export const buildYouTubeEmbedUrl = (
  videoId: string,
  startSec: number,
): string =>
  `https://www.youtube-nocookie.com/embed/${videoId}?start=${Math.floor(startSec)}&autoplay=1&rel=0`;

export const buildYouTubeWatchUrl = (
  videoId: string,
  startSec: number,
): string =>
  `https://www.youtube.com/watch?v=${videoId}&t=${Math.floor(startSec)}s`;

/**
 * Review videos follow the rules of an engine address: `https:`, or `http:` on this computer only,
 * and never with embedded credentials.
 */
const parseSafeUrl = (rawUrl: string | null | undefined): URL | null =>
  rawUrl && normalizeEngineUrl(rawUrl) !== null ? new URL(rawUrl.trim()) : null;

const isYouTubeUrl = ({ hostname }: URL): boolean =>
  YOUTUBE_HOSTS.has(hostname) || YOUTUBE_SHORT_HOSTS.has(hostname);

const findYouTubeId = ({ hostname, pathname, searchParams }: URL): string => {
  const [first = "", second = ""] = pathname.split("/").filter(Boolean);
  if (YOUTUBE_SHORT_HOSTS.has(hostname)) return first;
  if (first === "watch") return searchParams.get("v") ?? "";
  return YOUTUBE_VIDEO_PATHS.has(first) ? second : "";
};

/** A page of YouTube without a video, such as a channel, cannot be played in any way. */
const parseYouTubeSource = (url: URL): ReviewVideoSource | null => {
  const videoId = findYouTubeId(url);
  return YOUTUBE_ID_PATTERN.test(videoId) && !YOUTUBE_RESERVED_IDS.has(videoId)
    ? { kind: "youtube", videoId }
    : null;
};

/** Query and hash are dropped, because a pasted address may hold a media token that has expired. */
const parseStudioEngineSource = ({
  origin,
  pathname,
}: URL): StudioEngineSource | null => {
  const match = ENGINE_PATH_PATTERN.exec(pathname);
  if (!match) return null;
  const engineBaseUrl = normalizeEngineUrl(
    `${origin}${pathname.slice(0, match.index)}`,
  );
  return engineBaseUrl === null
    ? null
    : {
        kind: "studio_engine",
        engineBaseUrl,
        projectId: match[1].toLowerCase(),
      };
};

/** Tells how a review video can be played; `null` if it is missing, unsafe or not a video. */
export const parseReviewVideoSource = (
  rawUrl: string | null | undefined,
): ReviewVideoSource | null => {
  const url = parseSafeUrl(rawUrl);
  if (!url) return null;
  if (isYouTubeUrl(url)) return parseYouTubeSource(url);
  return parseStudioEngineSource(url) ?? { kind: "direct", url: url.href };
};

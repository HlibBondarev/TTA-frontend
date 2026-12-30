import { describe, expect, it } from "vitest";
import {
  buildStudioReviewVideoUrl,
  buildYouTubeEmbedUrl,
  buildYouTubeWatchUrl,
  CLIP_LEAD_IN_SEC,
  getClipStartSec,
  isValidVideoTimeSec,
  parseReviewVideoSource,
} from "../utils/videoClipUrlUtils";

const VIDEO_ID = "dQw4w9WgXc_";
const PROJECT_ID = "40000000-0000-4000-8000-00000000abcd";
const ENGINE = "http://127.0.0.1:8000";
const ENGINE_VIDEO = `${ENGINE}/v1/studio/projects/${PROJECT_ID}/review-video`;

describe("clip times", () => {
  it("start two seconds before the event, but never before the video", () => {
    expect(CLIP_LEAD_IN_SEC).toBe(2);
    expect(getClipStartSec(123.5)).toBe(121.5);
    expect(getClipStartSec(2)).toBe(0);
    expect(getClipStartSec(0.5)).toBe(0);
  });

  it.each([0, 0.5, 7200])("accept %d seconds", (value) => {
    expect(isValidVideoTimeSec(value)).toBe(true);
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, null, undefined, "12"])(
    "refuse %s",
    (value) => {
      expect(isValidVideoTimeSec(value)).toBe(false);
    },
  );
});

describe("unsafe review video URLs", () => {
  it.each([
    ["nothing", undefined],
    ["null", null],
    ["an empty text", ""],
    ["blanks", "   "],
    ["no URL", "not a url"],
    ["a relative path", "/videos/match.mp4"],
    ["javascript:", "javascript:alert(1)"],
    ["javascript: in another case", " JaVaScRiPt:alert(1)"],
    ["data:", "data:video/mp4;base64,AAAA"],
    ["blob:", "blob:https://cdn.example.com/1234"],
    ["file:", "file:///C:/match.mp4"],
    ["ftp:", "ftp://cdn.example.com/match.mp4"],
    ["remote http:", "http://cdn.example.com/match.mp4"],
    ["http: of a private network", "http://192.168.0.10/match.mp4"],
    ["http: of a host that looks local", "http://localhost.example.com/a.mp4"],
    ["http: of YouTube", `http://www.youtube.com/watch?v=${VIDEO_ID}`],
    ["a user name", "https://user@cdn.example.com/match.mp4"],
    ["a password", "https://user:secret@cdn.example.com/match.mp4"],
    ["credentials of an engine", ENGINE_VIDEO.replace("//", "//user:secret@")],
    [
      "credentials that hide the host",
      `https://www.youtube.com@evil.example.com/watch?v=${VIDEO_ID}`,
    ],
  ])("are refused: %s", (_name, url) => {
    expect(parseReviewVideoSource(url)).toBeNull();
  });
});

describe("YouTube", () => {
  it.each([
    `https://www.youtube.com/watch?v=${VIDEO_ID}`,
    `https://youtube.com/watch?app=desktop&v=${VIDEO_ID}&t=42s`,
    `https://m.youtube.com/watch?v=${VIDEO_ID}`,
    `https://music.youtube.com/watch?v=${VIDEO_ID}&list=RDAMVM`,
    `https://WWW.YouTube.com/watch/?v=${VIDEO_ID}`,
    `https://www.youtube.com/embed/${VIDEO_ID}?start=5`,
    `https://www.youtube.com/shorts/${VIDEO_ID}`,
    `https://www.youtube.com/live/${VIDEO_ID}/`,
    `https://youtube-nocookie.com/embed/${VIDEO_ID}`,
    `https://www.youtube-nocookie.com/embed/${VIDEO_ID}`,
    `https://youtu.be/${VIDEO_ID}?si=abc`,
    `  https://www.youtu.be/${VIDEO_ID}  `,
  ])("is recognized: %s", (url) => {
    expect(parseReviewVideoSource(url)).toEqual({
      kind: "youtube",
      videoId: VIDEO_ID,
    });
  });

  it.each([
    "https://www.youtube.com/",
    "https://www.youtube.com/@channel",
    "https://www.youtube.com/watch",
    "https://www.youtube.com/watch?v=short",
    `https://www.youtube.com/watch?v=${VIDEO_ID}1`,
    `https://www.youtube.com/watch?v=${VIDEO_ID.slice(0, 10)}%22`,
    `https://www.youtube.com/playlist/${VIDEO_ID}`,
    "https://www.youtube.com/embed/videoseries?list=PL123",
    "https://www.youtube.com/embed/live_stream?channel=UC123",
    "https://youtu.be/",
  ])("has no video to play: %s", (url) => {
    expect(parseReviewVideoSource(url)).toBeNull();
  });

  it("is played by the privacy-enhanced player from a whole second", () => {
    expect(buildYouTubeEmbedUrl(VIDEO_ID, 121.9)).toBe(
      `https://www.youtube-nocookie.com/embed/${VIDEO_ID}?start=121&autoplay=1&rel=0`,
    );
    expect(buildYouTubeWatchUrl(VIDEO_ID, 121.9)).toBe(
      `https://www.youtube.com/watch?v=${VIDEO_ID}&t=121s`,
    );
  });
});

describe("local Match Studio engine", () => {
  const SOURCE = {
    kind: "studio_engine",
    engineBaseUrl: ENGINE,
    projectId: PROJECT_ID,
  };

  it.each([
    ENGINE_VIDEO,
    `${ENGINE_VIDEO}/`,
    `${ENGINE_VIDEO}?token=expired#t=5`,
    ENGINE_VIDEO.replace(PROJECT_ID, PROJECT_ID.toUpperCase()),
  ])("is recognized without its query: %s", (url) => {
    expect(parseReviewVideoSource(url)).toEqual(SOURCE);
  });

  it.each([
    "http://localhost:8123",
    "http://[::1]:8000",
    "https://engine.example.com",
    "https://example.com/video/engine",
  ])("may run at %s", (engineBaseUrl) => {
    expect(
      parseReviewVideoSource(
        `${engineBaseUrl}/v1/studio/projects/${PROJECT_ID}/review-video`,
      ),
    ).toEqual({ ...SOURCE, engineBaseUrl });
  });

  it.each([
    ENGINE_VIDEO.replace(PROJECT_ID, "project-1"),
    `${ENGINE_VIDEO}/clip.mp4`,
    ENGINE_VIDEO.replace("review-video", "native-crop"),
  ])("is not mistaken for another address: %s", (url) => {
    expect(parseReviewVideoSource(url)).toEqual({ kind: "direct", url });
  });

  it("gets an address without a token that can be read again", () => {
    const url = buildStudioReviewVideoUrl(
      ` ${ENGINE}/?token=old `,
      PROJECT_ID.toUpperCase(),
    );

    expect(url).toBe(ENGINE_VIDEO);
    expect(parseReviewVideoSource(url)).toEqual(SOURCE);
  });

  it("gets no address for an unsafe engine or an unknown project", () => {
    expect(
      buildStudioReviewVideoUrl("http://engine.example.com", PROJECT_ID),
    ).toBeNull();
    expect(buildStudioReviewVideoUrl(ENGINE, "../secrets")).toBeNull();
  });
});

describe("video files", () => {
  it.each([
    "https://cdn.example.com/match.mp4",
    "https://pub-1.r2.dev/match.mp4?signature=a%2Fb&expires=1",
    "http://localhost:9000/match.mp4",
    "http://127.0.0.1/match.mp4",
    "http://[::1]:9000/match.mp4",
    `https://notyoutube.com/watch?v=${VIDEO_ID}`,
  ])("are played as they are: %s", (url) => {
    expect(parseReviewVideoSource(` ${url} `)).toEqual({ kind: "direct", url });
  });
});

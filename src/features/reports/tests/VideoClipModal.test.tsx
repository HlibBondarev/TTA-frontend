import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installMediaElement,
  playTo,
} from "../../match-studio/tests/fixtures/mediaElement";
import {
  saveStudioConnection,
  type StudioConnection,
} from "../../match-studio/utils/studioConnectionStorage";
import { VideoClipModal } from "../components/VideoClipModal";
import type { ReviewVideoSource } from "../utils/videoClipUrlUtils";
import type { VideoClip } from "../utils/videoClipUtils";

const VIDEO_ID = "dQw4w9WgXcQ";
const VIDEO_URL = "https://cdn.example.com/match.mp4?signature=abc";
const PROJECT_ID = "40000000-0000-4000-8000-000000000001";
const ENGINE = "http://127.0.0.1:8000";
const API_KEY = "saved-api-key";
const HOUR_MS = 3_600_000;

const YOUTUBE: ReviewVideoSource = { kind: "youtube", videoId: VIDEO_ID };
const DIRECT: ReviewVideoSource = { kind: "direct", url: VIDEO_URL };
const STUDIO: ReviewVideoSource = {
  kind: "studio_engine",
  engineBaseUrl: ENGINE,
  projectId: PROJECT_ID,
};

const CLIP: VideoClip = {
  eventName: "Goal",
  isPositive: true,
  playerLabel: "#7 Forward",
  periodNumber: 2,
  matchTime: "03:15",
  videoTimeSec: 123.5,
};

let media: ReturnType<typeof installMediaElement>;
const onClose = vi.fn();

const renderClip = (source: ReviewVideoSource, clip: Partial<VideoClip> = {}) =>
  render(
    <VideoClipModal
      clip={{ ...CLIP, ...clip }}
      source={source}
      onClose={onClose}
    />,
  );

const getVideo = () => screen.getByLabelText<HTMLVideoElement>("Video clip");
const getFrame = () => screen.getByTitle("YouTube video clip");
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

const setDuration = (video: HTMLVideoElement, duration: number) =>
  Object.defineProperty(video, "duration", { value: duration });

/** Lets promises and timers settle. */
const passTime = (milliseconds = 0) =>
  act(() => vi.advanceTimersByTimeAsync(milliseconds));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  media = installMediaElement();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("event of the clip", () => {
  it("is described with its player, its match time and the start of the clip", () => {
    renderClip(DIRECT);

    const dialog = screen.getByRole("dialog", { name: "Video Clip" });
    expect(dialog).toHaveTextContent("Positive event:Goal");
    expect(dialog).toHaveTextContent("#7 Forward");
    expect(dialog).toHaveTextContent("Period 2 · 03:15");
    expect(dialog).toHaveTextContent("Starts at 02:01 · 2s before event");
    expect(dialog.querySelector(".bg-emerald-400")).toBeInTheDocument();
  });

  it("leaves out what is not known", () => {
    renderClip(DIRECT, {
      isPositive: false,
      playerLabel: null,
      periodNumber: null,
      matchTime: null,
    });

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Negative event:Goal");
    expect(dialog).not.toHaveTextContent("Period");
    expect(dialog.querySelector(".bg-rose-500")).toBeInTheDocument();
  });
});

describe("YouTube clip", () => {
  it("starts in the privacy-enhanced player two seconds before the event", () => {
    renderClip(YOUTUBE);

    expect(getFrame()).toHaveAttribute(
      "src",
      `https://www.youtube-nocookie.com/embed/${VIDEO_ID}?start=121&autoplay=1&rel=0`,
    );
    expect(getFrame()).toHaveClass("aspect-video");
  });

  it("starts again in a new player", () => {
    renderClip(YOUTUBE);
    const firstFrame = getFrame();

    click("Restart (-2s)");

    expect(firstFrame).not.toBeInTheDocument();
    expect(getFrame()).toHaveAttribute("src", firstFrame.getAttribute("src"));
  });

  it("can be opened on YouTube", () => {
    renderClip(YOUTUBE);

    const link = screen.getByRole("link", { name: "Open on YouTube" });
    expect(link).toHaveAttribute(
      "href",
      `https://www.youtube.com/watch?v=${VIDEO_ID}&t=121s`,
    );
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });
});

describe("clip of a video file", () => {
  it("plays from two seconds before the event, but jumps there only once", () => {
    renderClip(DIRECT);
    const video = getVideo();
    expect(video).toHaveAttribute("src", VIDEO_URL);
    expect(video).toHaveAttribute("preload", "metadata");
    expect(media.play).not.toHaveBeenCalled();

    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(121.5);
    expect(media.play).toHaveBeenCalledTimes(1);

    playTo(150, video);
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(150);
    expect(media.play).toHaveBeenCalledTimes(1);
  });

  it("stays within a video that is too short", () => {
    renderClip(DIRECT);
    setDuration(getVideo(), 90);

    fireEvent.loadedMetadata(getVideo());

    expect(getVideo().currentTime).toBe(90);
  });

  it("stays ready at its start when the browser refuses to play", async () => {
    media.play.mockRejectedValue(new DOMException("Not allowed"));
    renderClip(DIRECT);

    await act(async () => {
      fireEvent.loadedMetadata(getVideo());
    });

    expect(getVideo().currentTime).toBe(121.5);
    expect(screen.getByRole("button", { name: "Play" })).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("is controlled by its buttons", () => {
    renderClip(DIRECT);
    const video = getVideo();
    fireEvent.loadedMetadata(video);
    expect(screen.getByTitle("Position in the video")).toHaveTextContent(
      "02:01",
    );

    click("+5s");
    click("+1s");
    expect(video.currentTime).toBe(127.5);
    expect(screen.getByTitle("Position in the video")).toHaveTextContent(
      "02:07",
    );
    click("-5s");
    click("-1s");
    expect(video.currentTime).toBe(121.5);

    click("Pause");
    expect(video.paused).toBe(true);
    playTo(300, video);
    click("Restart (-2s)");
    expect(video.currentTime).toBe(121.5);
    expect(video.paused).toBe(false);
  });

  it.each(["0.5x", "1x", "1.5x", "2x"])("can be played at %s", (name) => {
    renderClip(DIRECT);

    click(name);
    fireEvent(getVideo(), new Event("ratechange"));

    expect(getVideo().playbackRate).toBe(Number.parseFloat(name));
    expect(screen.getByRole("button", { name })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("is controlled by the keyboard as soon as it is open", () => {
    renderClip(DIRECT);
    const video = getVideo();
    fireEvent.loadedMetadata(video);
    const player = screen.getByRole("region", { name: "Video player" });
    expect(player).toHaveFocus();

    fireEvent.keyDown(player, { key: "ArrowRight" });
    expect(video.currentTime).toBe(122.5);
    fireEvent.keyDown(player, { key: "ArrowRight", shiftKey: true });
    expect(video.currentTime).toBe(127.5);
    fireEvent.keyDown(player, { key: "ArrowLeft" });
    fireEvent.keyDown(player, { key: "ArrowLeft", shiftKey: true });
    expect(video.currentTime).toBe(121.5);
    fireEvent.keyDown(player, { key: " " });
    expect(video.paused).toBe(true);
    fireEvent.keyDown(player, { key: " " });
    expect(video.paused).toBe(false);
  });

  it("leaves the space bar to a focused button", () => {
    renderClip(DIRECT);
    fireEvent.loadedMetadata(getVideo());

    const isDefaultAllowed = fireEvent.keyDown(
      screen.getByRole("button", { name: "Close dialog" }),
      { key: " " },
    );

    expect(isDefaultAllowed).toBe(true);
    expect(getVideo().paused).toBe(false);
  });

  it("explains a failure, links to the file and tries again from the start", () => {
    renderClip(DIRECT);
    const failedVideo = getVideo();
    fireEvent.error(failedVideo);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The video cannot be played here.",
    );
    const link = screen.getByRole("link", { name: "Open Video URL" });
    expect(link).toHaveAttribute("href", VIDEO_URL);
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    click("Retry");

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(failedVideo).not.toBeInTheDocument();
    fireEvent.loadedMetadata(getVideo());
    expect(getVideo().currentTime).toBe(121.5);
  });
});

describe("clip of a local engine", () => {
  const fetchMock = vi.fn<typeof fetch>();
  let tokenCount = 0;

  const saveConnection = (changes: Partial<StudioConnection> = {}) =>
    saveStudioConnection({
      baseUrl: ENGINE,
      apiKey: API_KEY,
      isKeyRemembered: true,
      ...changes,
    });
  const getVideoUrl = (token: string) =>
    `${ENGINE}/v1/studio/projects/${PROJECT_ID}/review-video?token=${token}`;
  const openClip = async () => {
    renderClip(STUDIO);
    await passTime();
  };

  beforeEach(() => {
    vi.useFakeTimers();
    tokenCount = 0;
    fetchMock.mockReset().mockImplementation(async () => {
      tokenCount += 1;
      return Response.json({
        token: `token-${tokenCount}`,
        expiresAt: new Date(Date.now() + HOUR_MS).toISOString(),
      });
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  it("gets a token with the saved key, which never becomes a part of an address", async () => {
    saveConnection();
    await openClip();

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      `${ENGINE}/v1/studio/projects/${PROJECT_ID}/media-token`,
      expect.objectContaining({
        method: "POST",
        headers: { "X-Internal-Api-Key": API_KEY },
      }),
    );
    expect(getVideo().src).toBe(getVideoUrl("token-1"));
    expect(document.body.innerHTML).not.toContain(API_KEY);

    fireEvent.loadedMetadata(getVideo());
    expect(getVideo().currentTime).toBe(121.5);
    expect(getVideo().paused).toBe(false);
  });

  it("goes on where it was when its token is replaced", async () => {
    saveConnection();
    await openClip();
    const video = getVideo();
    fireEvent.loadedMetadata(video);
    playTo(140, video);

    await passTime(HOUR_MS);
    expect(video.src).toBe(getVideoUrl("token-2"));
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(140);
    expect(video.paused).toBe(false);

    click("Restart (-2s)");
    expect(video.currentTime).toBe(121.5);
  });

  it("tries a failed video once more by itself, and then on request", async () => {
    saveConnection();
    await openClip();
    const video = getVideo();
    fireEvent.error(video);
    await passTime();
    expect(video.src).toBe(getVideoUrl("token-2"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    fireEvent.error(video);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The review video cannot be played.",
    );
    click("Retry");
    await passTime();

    expect(video.src).toBe(getVideoUrl("token-3"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(121.5);
  });

  it("explains an engine that is offline and retries", async () => {
    saveConnection();
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await openClip();

    expect(screen.getByRole("alert")).toHaveTextContent(
      `Cannot reach the local engine at ${ENGINE}.`,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Match Studio → Engine Settings",
    );
    click("Retry");
    await passTime();

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(getVideo().src).toBe(getVideoUrl("token-1"));
  });

  it("uses a corrected key after a retry", async () => {
    saveConnection({ apiKey: "wrong-key" });
    fetchMock.mockResolvedValueOnce(
      Response.json({ detail: "The API key is wrong." }, { status: 401 }),
    );
    await openClip();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The API key is wrong.",
    );

    saveConnection();
    click("Retry");
    await passTime();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.lastCall?.[1]).toMatchObject({
      headers: { "X-Internal-Api-Key": API_KEY },
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each([
    "http://127.0.0.1:8001",
    "http://localhost:8000",
    "https://engine.example.com",
    `${ENGINE}/other`,
  ])("never sends the key of %s", async (baseUrl) => {
    saveConnection({ baseUrl });
    await openClip();

    expect(screen.getByRole("alert")).toHaveTextContent(
      `Engine Settings of this browser hold another address: ${baseUrl}.`,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      `hosted on the local Match Studio engine at ${ENGINE}`,
    );
    expect(screen.queryByLabelText("Video clip")).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks for a key and reads the settings again on retry", async () => {
    saveConnection({ apiKey: "" });
    await openClip();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This browser has no API key for the engine.",
    );
    click("Retry");
    await passTime();
    expect(fetchMock).not.toHaveBeenCalled();

    saveConnection();
    click("Retry");
    await passTime();

    expect(getVideo().src).toBe(getVideoUrl("token-1"));
  });
});

describe("key of a local engine that another tab clears", () => {
  const KEY_ITEM = "tta-match-studio-api-key";
  const NO_KEY = "This browser has no API key for the engine.";
  const fetchMock = vi.fn<typeof fetch>();

  const openClip = async (isKeyRemembered: boolean) => {
    saveStudioConnection({ baseUrl: ENGINE, apiKey: API_KEY, isKeyRemembered });
    renderClip(STUDIO);
    await passTime();
  };
  /** `localStorage` is shared, but another tab cannot reach the session storage of this one. */
  const clearKeyInAnotherTab = () =>
    act(() => {
      localStorage.removeItem(KEY_ITEM);
      globalThis.dispatchEvent(new StorageEvent("storage", { key: KEY_ITEM }));
    });

  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock.mockReset().mockImplementation(async () =>
      Response.json({
        token: "token",
        expiresAt: new Date(Date.now() + HOUR_MS).toISOString(),
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
  });

  it("is not used any more, and the video closes", async () => {
    await openClip(true);
    const video = getVideo();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    clearKeyInAnotherTab();

    expect(video).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(NO_KEY);
    await passTime(3 * HOUR_MS);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    saveStudioConnection({
      baseUrl: ENGINE,
      apiKey: API_KEY,
      isKeyRemembered: true,
    });
    click("Retry");
    await passTime();
    expect(getVideo()).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("stops a request for a token that is still running", async () => {
    fetchMock.mockReturnValue(new Promise(() => undefined));
    await openClip(true);
    const signal = fetchMock.mock.lastCall?.[1]?.signal;
    expect(signal?.aborted).toBe(false);

    clearKeyInAnotherTab();

    expect(signal?.aborted).toBe(true);
    expect(screen.getByRole("alert")).toHaveTextContent(NO_KEY);
  });

  it("stays in use if only this tab has it", async () => {
    await openClip(false);
    const video = getVideo();

    clearKeyInAnotherTab();

    expect(video).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await passTime(HOUR_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("closing the clip", () => {
  it.each([
    ["its button", () => click("Close dialog")],
    ["Escape", () => fireEvent.keyDown(document.body, { key: "Escape" })],
  ])("works with %s", (_name, close) => {
    renderClip(DIRECT);

    close();

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

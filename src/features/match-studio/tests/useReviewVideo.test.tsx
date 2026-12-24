import { act, fireEvent, render, screen } from "@testing-library/react";
import React, { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RECOVERY_INTERVAL_MS, useReviewVideo } from "../hooks/useReviewVideo";
import { RETRY_DELAY_MS } from "../hooks/useStudioMediaToken";
import { getVideo, installMediaElement } from "./fixtures/mediaElement";
import {
  createEngineClientMock,
  getTestVideoUrl,
  PROJECT_ID,
  type EngineClientMock,
} from "./fixtures/studioFixtures";

const HOUR_MS = 3_600_000;

let client: EngineClientMock;
let media: ReturnType<typeof installMediaElement>;

const Player: React.FC = () => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const source = useReviewVideo(client, PROJECT_ID, videoRef);
  return (
    <>
      <video
        ref={videoRef}
        aria-label="Review video"
        onError={source.handleError}
        onLoadedMetadata={source.handleLoaded}
      >
        <track kind="captions" />
      </video>
      {source.errorMessage && <p role="alert">{source.errorMessage}</p>}
      <button type="button" onClick={source.retry}>
        Retry
      </button>
    </>
  );
};

const passTime = (milliseconds = 0) =>
  act(() => vi.advanceTimersByTimeAsync(milliseconds));

const openVideo = async () => {
  render(<Player />);
  await passTime();
  return getVideo();
};

const fail = async (video: HTMLVideoElement) => {
  fireEvent.error(video);
  await passTime();
};

beforeEach(() => {
  vi.useFakeTimers();
  media = installMediaElement();
  client = createEngineClientMock();
  let count = 0;
  client.createMediaToken.mockImplementation(() => {
    count += 1;
    return Promise.resolve({
      token: `token-${count}`,
      expiresAt: new Date(Date.now() + 4 * HOUR_MS).toISOString(),
    });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useReviewVideo", () => {
  it("loads the video with the token of the project", async () => {
    const video = await openVideo();

    expect(client.getReviewVideoUrl).toHaveBeenCalledExactlyOnceWith(
      PROJECT_ID,
      "token-1",
    );
    expect(video.src).toBe(getTestVideoUrl("token-1"));
    expect(media.play).not.toHaveBeenCalled();
  });

  it("goes on where it was when the token is replaced", async () => {
    const video = await openVideo();
    await act(() => video.play());
    video.currentTime = 321.5;

    await passTime(4 * HOUR_MS);

    expect(video.src).toBe(getTestVideoUrl("token-2"));
    expect(video.currentTime).toBe(321.5);
    expect(media.play).toHaveBeenCalledTimes(2);
  });

  it("stays paused when the token is replaced during a pause", async () => {
    const video = await openVideo();
    video.currentTime = 50;

    await passTime(4 * HOUR_MS);

    expect(video.src).toBe(getTestVideoUrl("token-2"));
    expect(video.currentTime).toBe(50);
    expect(media.play).not.toHaveBeenCalled();
  });

  it("recovers from an expired address by itself", async () => {
    const video = await openVideo();
    video.currentTime = 100;

    await fail(video);

    expect(video.src).toBe(getTestVideoUrl("token-2"));
    expect(video.currentTime).toBe(100);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("explains a video that fails again at once instead of trying forever", async () => {
    const video = await openVideo();
    await fail(video);
    await fail(video);

    expect(client.createMediaToken).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The review video cannot be played.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await passTime();
    expect(video.src).toBe(getTestVideoUrl("token-3"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("recovers again after some time", async () => {
    const video = await openVideo();
    await fail(video);
    await passTime(RECOVERY_INTERVAL_MS);

    await fail(video);

    expect(client.createMediaToken).toHaveBeenCalledTimes(3);
  });

  it("forgets a failure once the video is loaded", async () => {
    const video = await openVideo();
    await fail(video);
    await fail(video);

    fireEvent.loadedMetadata(video);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("explains a failed video for which there is no new address", async () => {
    const video = await openVideo();
    fireEvent.loadedMetadata(video);
    video.currentTime = 100;
    client.createMediaToken.mockRejectedValueOnce(
      new Error("Cannot reach it."),
    );

    await fail(video);
    expect(screen.getByRole("alert")).toHaveTextContent("Cannot reach it.");

    // The next attempt follows by itself.
    await passTime(RETRY_DELAY_MS);
    fireEvent.loadedMetadata(video);
    expect(video.src).toBe(getTestVideoUrl("token-2"));
    expect(video.currentTime).toBe(100);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not mind a token that cannot be renewed while the video plays", async () => {
    const video = await openVideo();
    fireEvent.loadedMetadata(video);
    client.createMediaToken.mockRejectedValueOnce(
      new Error("Cannot reach it."),
    );

    await passTime(4 * HOUR_MS - 5 * 60_000);

    expect(client.createMediaToken).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("explains why there is no access to the video", async () => {
    client.createMediaToken.mockRejectedValue(new Error("Cannot reach it."));

    const video = await openVideo();

    expect(video).not.toHaveAttribute("src");
    expect(screen.getByRole("alert")).toHaveTextContent("Cannot reach it.");
  });

  it("survives a browser that refuses to play", async () => {
    const video = await openVideo();
    await act(() => video.play());
    media.play.mockRejectedValueOnce(new DOMException("No", "NotAllowedError"));

    await fail(video);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

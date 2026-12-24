import { act, fireEvent, screen } from "@testing-library/react";
import { vi } from "vitest";

/** jsdom knows media elements, but it neither plays them nor reports that they play. */

const playing = new WeakSet<HTMLMediaElement>();

/** Lets media elements play and pause; restore it with `vi.restoreAllMocks()`. */
export const installMediaElement = () => {
  const { prototype } = HTMLMediaElement;
  vi.spyOn(prototype, "paused", "get").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    return !playing.has(this);
  });
  const play = vi.spyOn(prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    playing.add(this);
    this.dispatchEvent(new Event("play"));
    return Promise.resolve();
  });
  const pause = vi.spyOn(prototype, "pause").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    if (!playing.delete(this)) return;
    this.dispatchEvent(new Event("pause"));
  });
  return { play, pause };
};

export const getVideo = (): HTMLVideoElement =>
  screen.getByLabelText<HTMLVideoElement>("Review video");

/** The playback reaches a moment by itself. */
export const playTo = (timeSec: number, video = getVideo()): void => {
  video.currentTime = timeSec;
  fireEvent.timeUpdate(video);
};

/** Somebody drags the slider of the browser controls to a moment. */
export const scrubTo = (timeSec: number, video = getVideo()): void => {
  video.currentTime = timeSec;
  fireEvent.seeking(video);
  fireEvent.timeUpdate(video);
};

/** Plays the video and lets the promise of the browser settle. */
export const startPlaying = (video = getVideo()): Promise<void> =>
  act(() => video.play());

import { act, fireEvent, render, screen } from "@testing-library/react";
import React, { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePlayerShortcuts } from "../hooks/usePlayerShortcuts";
import {
  useStudioPlayback,
  type StudioPlayback,
} from "../hooks/useStudioPlayback";
import type { DeadInterval } from "../utils/deadTimeSkipUtils";
import {
  getVideo,
  installMediaElement,
  playTo,
  scrubTo,
  startPlaying,
} from "./fixtures/mediaElement";

const GOAL: DeadInterval = { startSec: 100, endSec: 160, resumeSec: 157 };
const TIMEOUT: DeadInterval = { startSec: 300, endSec: 360, resumeSec: 357 };
const INTERVALS: readonly DeadInterval[] = [GOAL, TIMEOUT];

let playback: StudioPlayback;
let media: ReturnType<typeof installMediaElement>;
const clearSelection = vi.fn();
const onButtonClick = vi.fn();
const selectNeighbor = vi.fn();
const confirmSelected = vi.fn();
const acceptTopCandidate = vi.fn();
const LIST_ACTIONS = { selectNeighbor, confirmSelected, acceptTopCandidate };

const Player: React.FC<{
  intervals?: readonly DeadInterval[];
  isHidden?: boolean;
  isInert?: boolean;
  /** Actions that only some steps have. */
  listActions?: Partial<typeof LIST_ACTIONS>;
}> = ({
  intervals = INTERVALS,
  isHidden = false,
  isInert = false,
  listActions,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const current = useStudioPlayback(intervals);
  const { videoRef, videoHandlers, togglePlay, step } = current;
  usePlayerShortcuts(containerRef, {
    togglePlay,
    step,
    clearSelection,
    ...listActions,
  });
  React.useEffect(() => {
    playback = current;
  });
  return (
    <div hidden={isHidden} inert={isInert}>
      <div ref={containerRef}>
        <video ref={videoRef} aria-label="Review video" {...videoHandlers}>
          <track kind="captions" />
        </video>
        <button type="button" onClick={onButtonClick}>
          Cap
        </button>
        <a href="#help">Help</a>
        <details>
          <summary>More</summary>
        </details>
        <div role="button" tabIndex={0} aria-label="Custom" />
        <input type="checkbox" aria-label="Check" />
        <input aria-label="Text" />
        <select aria-label="Select" />
        <textarea aria-label="Area" />
        <div contentEditable suppressContentEditableWarning aria-label="Editor">
          <b>Bold</b>
        </div>
      </div>
    </div>
  );
};

const press = (
  key: string,
  options: KeyboardEventInit = {},
  target: Element = document.body,
) => fireEvent.keyDown(target, { key, ...options });

beforeEach(() => {
  media = installMediaElement();
  clearSelection.mockClear();
  onButtonClick.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useStudioPlayback", () => {
  it("follows the video", async () => {
    render(<Player />);
    expect(playback).toMatchObject({
      currentSec: 0,
      isPlaying: false,
      rate: 1,
      isSkipEnabled: true,
    });

    act(() => playback.togglePlay());
    expect(playback.isPlaying).toBe(true);
    playTo(12.3456789);
    expect(playback.currentSec).toBeCloseTo(12.3456789, 6);
    expect(playback.readTimeSec()).toBeCloseTo(12.346, 6);

    getVideo().currentTime = 13;
    act(() => playback.togglePlay());
    expect(playback).toMatchObject({ isPlaying: false, currentSec: 13 });
  });

  it("keeps the speed for the next address of the video", () => {
    render(<Player />);

    act(() => playback.setRate(2));

    expect(playback.rate).toBe(2);
    expect(getVideo()).toMatchObject({
      playbackRate: 2,
      defaultPlaybackRate: 2,
    });
  });

  it("stays within the video", () => {
    render(<Player />);
    act(() => playback.seek(5000));
    expect(playback.currentSec).toBe(5000);

    Object.defineProperty(getVideo(), "duration", { value: 1200 });
    act(() => playback.seek(5000));
    expect(getVideo().currentTime).toBe(1200);
    act(() => playback.step(-1300));
    expect(getVideo().currentTime).toBe(0);
    expect(playback.currentSec).toBe(0);
  });

  it("skips to 3 seconds before the restart", async () => {
    render(<Player />);
    await startPlaying();

    playTo(99.5);
    expect(getVideo().currentTime).toBeCloseTo(99.5);
    playTo(100.1);

    expect(getVideo().currentTime).toBe(157);
    // The rest of the break is played.
    fireEvent.seeking(getVideo());
    playTo(157.2);
    expect(getVideo().currentTime).toBeCloseTo(157.2);
  });

  it.each([
    ["the browser controls", (timeSec: number) => scrubTo(timeSec)],
    ["a jump", (timeSec: number) => act(() => playback.seek(timeSec))],
  ])(
    "plays dead time that was chosen with %s until its end",
    async (_case, jumpTo) => {
      render(<Player />);
      await startPlaying();

      jumpTo(110);
      playTo(110.3);
      playTo(150);
      expect(getVideo().currentTime).toBe(150);

      // The next break is skipped again.
      playTo(200);
      playTo(300.2);
      expect(getVideo().currentTime).toBe(357);
    },
  );

  it("still plays the chosen dead time after the draft was updated", async () => {
    const { rerender } = render(<Player />);
    await startPlaying();
    scrubTo(110);

    rerender(<Player intervals={[{ ...GOAL }, { ...TIMEOUT }]} />);
    playTo(110.3);

    expect(getVideo().currentTime).toBeCloseTo(110.3);
  });

  it("does not skip while it is paused, seeking or switched off", async () => {
    render(<Player />);
    playTo(120);
    expect(getVideo().currentTime).toBe(120);

    await startPlaying();
    const seeking = vi
      .spyOn(HTMLMediaElement.prototype, "seeking", "get")
      .mockReturnValue(true);
    playTo(120);
    expect(getVideo().currentTime).toBe(120);
    seeking.mockRestore();

    act(() => playback.toggleSkip());
    expect(playback.isSkipEnabled).toBe(false);
    playTo(121);
    expect(getVideo().currentTime).toBe(121);
  });

  it("leaves the dead time at once when it is switched on", async () => {
    render(<Player />);
    await startPlaying();
    act(() => playback.toggleSkip());
    scrubTo(120);

    act(() => playback.toggleSkip());
    playTo(120.2);

    expect(getVideo().currentTime).toBe(157);
  });

  it("does nothing without a video", () => {
    const { unmount } = render(<Player />);
    const last = playback;
    unmount();

    last.seek(10);
    last.setRate(2);
    last.togglePlay();

    expect(last.readTimeSec()).toBe(0);
    expect(media.play).not.toHaveBeenCalled();
  });

  it("survives a browser that refuses to play", async () => {
    render(<Player />);
    media.play.mockRejectedValueOnce(new DOMException("No", "NotAllowedError"));

    await act(async () => playback.togglePlay());

    expect(playback.isPlaying).toBe(false);
  });
});

describe("usePlayerShortcuts", () => {
  it.each([
    ["ArrowLeft", false, 49],
    ["ArrowRight", false, 51],
    ["ArrowLeft", true, 45],
    ["ArrowRight", true, 55],
  ])("moves with %s (Shift: %s) to %d seconds", (key, shiftKey, expected) => {
    render(<Player />);
    scrubTo(50);

    // The event returns false when the browser must not handle the key, too.
    expect(press(key, { shiftKey })).toBe(false);

    expect(getVideo().currentTime).toBe(expected);
  });

  it("plays and pauses with the space bar", () => {
    render(<Player />);

    expect(press(" ")).toBe(false);
    expect(playback.isPlaying).toBe(true);
    // A key that is held down does not switch back and forth.
    press(" ", { repeat: true });
    expect(playback.isPlaying).toBe(true);
    press(" ", {}, getVideo());
    expect(playback.isPlaying).toBe(false);
  });

  it("clears the selection with Escape", () => {
    render(<Player />);

    press("Escape");

    expect(clearSelection).toHaveBeenCalledTimes(1);
  });

  it.each(["Text", "Select", "Area", "Editor"])(
    "ignores what is typed into: %s",
    (label) => {
      render(<Player />);
      scrubTo(50);
      const field = screen.getByLabelText(label);
      const target = field.querySelector("b") ?? field;

      for (const key of [" ", "ArrowLeft", "Escape"]) {
        expect(press(key, {}, target)).toBe(true);
      }

      expect(getVideo().currentTime).toBe(50);
      expect(playback.isPlaying).toBe(false);
      expect(clearSelection).not.toHaveBeenCalled();
    },
  );

  it.each([{ ctrlKey: true }, { metaKey: true }, { altKey: true }])(
    "leaves shortcuts of the browser alone: %j",
    (modifier) => {
      render(<Player />);
      scrubTo(50);

      expect(press("ArrowLeft", modifier)).toBe(true);

      expect(getVideo().currentTime).toBe(50);
    },
  );

  it("keeps its keys from the browser controls, which would react as well", () => {
    render(<Player />);
    const onNativeKey = vi.fn();
    getVideo().addEventListener("keydown", onNativeKey);

    for (const key of [" ", "ArrowLeft", "ArrowRight"]) {
      press(key, {}, getVideo());
    }
    expect(onNativeKey).not.toHaveBeenCalled();
    press("Tab", {}, getVideo());

    expect(onNativeKey).toHaveBeenCalledTimes(1);
  });

  it.each([{ isHidden: true }, { isInert: true }])(
    "does nothing while the step is not available: %j",
    (props) => {
      render(<Player {...props} />);

      expect(press(" ")).toBe(true);

      expect(media.play).not.toHaveBeenCalled();
    },
  );

  it("lets the space bar press a button that was reached with the keyboard", () => {
    render(<Player />);
    const button = screen.getByRole("button", { name: "Cap" });
    button.focus();

    expect(press(" ", {}, button)).toBe(true);

    expect(media.play).not.toHaveBeenCalled();
  });

  it("frees the focus when a button is clicked, so that the keys reach the video", () => {
    render(<Player />);
    const input = screen.getByLabelText("Text");
    const button = screen.getByRole("button", { name: "Cap" });
    input.focus();

    // The browser would move the focus to the button.
    expect(fireEvent.mouseDown(button)).toBe(false);
    fireEvent.click(button);

    expect(document.body).toHaveFocus();
    expect(onButtonClick).toHaveBeenCalledTimes(1);
    expect(fireEvent.mouseDown(input)).toBe(true);
  });

  it.each(["Help", "More", "Custom", "Check"])(
    "leaves the space bar to what it activates: %s",
    (name) => {
      render(<Player />);
      const element =
        screen.queryByLabelText(name) ?? screen.getByText(name);

      expect(press(" ", {}, element)).toBe(true);

      expect(media.play).not.toHaveBeenCalled();
      // The other keys still reach the video.
      expect(press("ArrowRight", {}, element)).toBe(false);
    },
  );

  it("does not react to Shift and to a key that is held down", () => {
    render(<Player listActions={LIST_ACTIONS} />);

    for (const init of [{ shiftKey: true }, { repeat: true }]) {
      press("Escape", init);
      press("]", { code: "BracketRight", ...init });
      press("c", { code: "KeyC", ...init });
      press("1", { code: "Digit1", ...init });
    }
    expect(press(" ", { shiftKey: true })).toBe(true);

    expect(clearSelection).not.toHaveBeenCalled();
    expect(media.play).not.toHaveBeenCalled();
    for (const action of Object.values(LIST_ACTIONS)) {
      expect(action).not.toHaveBeenCalled();
    }
  });

  it.each([
    ["English", { previous: "[", next: "]", confirm: "c" }],
    ["Ukrainian", { previous: "х", next: "ї", confirm: "с" }],
  ])("knows the keys of the list on a keyboard: %s", (_layout, keys) => {
    render(<Player listActions={LIST_ACTIONS} />);

    expect(press(keys.previous, { code: "BracketLeft" })).toBe(false);
    expect(selectNeighbor).toHaveBeenLastCalledWith("previous");
    expect(press(keys.next, { code: "BracketRight" })).toBe(false);
    expect(selectNeighbor).toHaveBeenLastCalledWith("next");
    expect(press(keys.confirm, { code: "KeyC" })).toBe(false);
    expect(confirmSelected).toHaveBeenCalledTimes(1);
    expect(press("1", { code: "Digit1" })).toBe(false);

    expect(acceptTopCandidate).toHaveBeenCalledTimes(1);
  });

  it("leaves the keys of the list alone if there is none", () => {
    render(<Player />);

    for (const code of ["BracketLeft", "BracketRight", "KeyC", "Digit1"]) {
      expect(press("x", { code })).toBe(true);
    }
  });

  it("leaves copying to the browser", () => {
    render(<Player listActions={LIST_ACTIONS} />);

    expect(press("c", { code: "KeyC", ctrlKey: true })).toBe(true);
    expect(press("c", { code: "KeyC", metaKey: true })).toBe(true);

    expect(confirmSelected).not.toHaveBeenCalled();
  });

  it("stops listening when the step is closed", () => {
    const { unmount } = render(<Player />);

    unmount();
    press("Escape");

    expect(clearSelection).not.toHaveBeenCalled();
  });
});

import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DESKTOP_MIN_WIDTH_PX,
  useDesktopViewport,
} from "../../hooks/useDesktopViewport";

const resizeTo = (width: number): void => {
  vi.stubGlobal("innerWidth", width);
  act(() => {
    globalThis.dispatchEvent(new Event("resize"));
  });
};

/** Media query list whose result the test controls. */
const stubMatchMedia = (matches: boolean) => {
  const query = Object.assign(new EventTarget(), { matches });
  const matchMedia = vi.fn(() => query);
  vi.stubGlobal("matchMedia", matchMedia);
  return {
    matchMedia,
    change: (nextMatches: boolean) => {
      query.matches = nextMatches;
      act(() => {
        query.dispatchEvent(new Event("change"));
      });
    },
  };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useDesktopViewport", () => {
  it("starts at a width of 1024 pixels", () => {
    vi.stubGlobal("innerWidth", 1023);
    const { result } = renderHook(() => useDesktopViewport());

    expect(DESKTOP_MIN_WIDTH_PX).toBe(1024);
    expect(result.current).toBe(false);

    resizeTo(1024);
    expect(result.current).toBe(true);

    resizeTo(800);
    expect(result.current).toBe(false);
  });

  it("follows the media query where the browser supports it", () => {
    const { matchMedia, change } = stubMatchMedia(true);
    const { result } = renderHook(() => useDesktopViewport());

    expect(matchMedia).toHaveBeenCalledWith("(min-width: 1024px)");
    expect(result.current).toBe(true);

    change(false);
    expect(result.current).toBe(false);
  });

  it("stops listening on unmount", () => {
    const removeSpy = vi.spyOn(globalThis, "removeEventListener");
    const { unmount } = renderHook(() => useDesktopViewport());

    unmount();

    expect(removeSpy).toHaveBeenCalledWith("resize", expect.any(Function));
    removeSpy.mockRestore();
  });
});

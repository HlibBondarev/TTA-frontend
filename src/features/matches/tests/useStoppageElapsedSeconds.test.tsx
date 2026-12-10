import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  STOPPAGE_TICK_INTERVAL_MS,
  useStoppageElapsedSeconds,
} from "../hooks/useStoppageElapsedSeconds";

const NOW_MS = Date.parse("2026-09-03T10:05:00.000Z");

interface HookProps {
  isClockStopped: boolean;
  stoppageStartedAt: string | null | undefined;
}

const renderElapsed = (initialProps: HookProps) =>
  renderHook(
    ({ isClockStopped, stoppageStartedAt }: HookProps) =>
      useStoppageElapsedSeconds(isClockStopped, stoppageStartedAt),
    { initialProps },
  );

const advanceSeconds = (seconds: number) => {
  act(() => {
    vi.advanceTimersByTime(seconds * STOPPAGE_TICK_INTERVAL_MS);
  });
};

describe("useStoppageElapsedSeconds", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW_MS);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("returns 0 and registers no timer while the clock is running", () => {
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");

    const { result } = renderElapsed({
      isClockStopped: false,
      stoppageStartedAt: new Date(NOW_MS - 30_000).toISOString(),
    });

    expect(result.current).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(setIntervalSpy).not.toHaveBeenCalled();

    advanceSeconds(5);
    expect(result.current).toBe(0);
  });

  it("measures from stoppageStartedAt immediately and ticks every second", () => {
    const { result } = renderElapsed({
      isClockStopped: true,
      stoppageStartedAt: new Date(NOW_MS - 65_000).toISOString(),
    });

    expect(result.current).toBe(65);

    advanceSeconds(1);
    expect(result.current).toBe(66);

    advanceSeconds(10);
    expect(result.current).toBe(76);
  });

  it("starts from 0 for a stoppage that has just started", () => {
    const { result } = renderElapsed({
      isClockStopped: true,
      stoppageStartedAt: new Date(NOW_MS).toISOString(),
    });

    expect(result.current).toBe(0);

    advanceSeconds(14);
    expect(result.current).toBe(14);
  });

  it("measures from the transition time when an earlier stoppage start is restored after mount", () => {
    const { result, rerender } = renderElapsed({
      isClockStopped: false,
      stoppageStartedAt: null,
    });
    expect(result.current).toBe(0);

    act(() => {
      vi.setSystemTime(NOW_MS + 5_000);
    });
    rerender({
      isClockStopped: true,
      stoppageStartedAt: new Date(NOW_MS - 60_000).toISOString(),
    });

    // No interval has fired yet: the value must already reflect "now".
    expect(result.current).toBe(65);

    advanceSeconds(1);
    expect(result.current).toBe(66);
  });

  it("does not reuse the previous stoppage's last tick for a new stoppage", () => {
    const { result, rerender } = renderElapsed({
      isClockStopped: true,
      stoppageStartedAt: new Date(NOW_MS).toISOString(),
    });

    advanceSeconds(10);
    expect(result.current).toBe(10);

    rerender({ isClockStopped: false, stoppageStartedAt: null });

    act(() => {
      vi.setSystemTime(Date.now() + 120_000);
    });
    rerender({
      isClockStopped: true,
      stoppageStartedAt: new Date(Date.now() - 7_000).toISOString(),
    });

    expect(result.current).toBe(7);
  });

  it("falls back to the moment the clock stopped when stoppageStartedAt is missing or invalid", () => {
    const { result, rerender } = renderElapsed({
      isClockStopped: false,
      stoppageStartedAt: null,
    });

    act(() => {
      vi.setSystemTime(NOW_MS + 60_000);
    });
    rerender({ isClockStopped: true, stoppageStartedAt: "invalid-date" });

    expect(result.current).toBe(0);

    advanceSeconds(3);
    expect(result.current).toBe(3);
  });

  it("restarts the fallback measurement for a new stoppage", () => {
    const { result, rerender } = renderElapsed({
      isClockStopped: true,
      stoppageStartedAt: undefined,
    });

    advanceSeconds(20);
    expect(result.current).toBe(20);

    rerender({ isClockStopped: false, stoppageStartedAt: undefined });
    expect(result.current).toBe(0);

    advanceSeconds(30);
    rerender({ isClockStopped: true, stoppageStartedAt: undefined });
    expect(result.current).toBe(0);

    advanceSeconds(2);
    expect(result.current).toBe(2);
  });

  it("clears the interval when the clock resumes", () => {
    const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval");
    const { result, rerender } = renderElapsed({
      isClockStopped: true,
      stoppageStartedAt: new Date(NOW_MS).toISOString(),
    });

    expect(vi.getTimerCount()).toBe(1);

    rerender({ isClockStopped: false, stoppageStartedAt: null });

    expect(result.current).toBe(0);
    expect(clearIntervalSpy).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears the interval on unmount", () => {
    const { unmount } = renderElapsed({
      isClockStopped: true,
      stoppageStartedAt: new Date(NOW_MS).toISOString(),
    });

    expect(vi.getTimerCount()).toBe(1);

    unmount();

    expect(vi.getTimerCount()).toBe(0);
  });
});

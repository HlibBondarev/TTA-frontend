import { act, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getRefreshDelayMs,
  MAX_REFRESH_DELAY_MS,
  MIN_REFRESH_DELAY_MS,
  RETRY_DELAY_MS,
  UNKNOWN_EXPIRY_DELAY_MS,
  useStudioMediaToken,
} from "../hooks/useStudioMediaToken";
import type { StudioMediaToken } from "../types/studioEngineTypes";
import {
  createEngineClientMock,
  PROJECT_ID,
  type EngineClientMock,
} from "./fixtures/studioFixtures";

const NOW = Date.parse("2026-12-06T08:00:00Z");
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

let client: EngineClientMock;

const isoAfter = (milliseconds: number) =>
  new Date(Date.now() + milliseconds).toISOString();

/** Mints tokens that are valid for some time. */
const mintTokens = (lifetimeMs: number) => {
  let count = 0;
  client.createMediaToken.mockImplementation(() => {
    count += 1;
    return Promise.resolve({
      token: `token-${count}`,
      expiresAt: isoAfter(lifetimeMs),
    });
  });
};

const passTime = (milliseconds = 0) =>
  act(() => vi.advanceTimersByTimeAsync(milliseconds));

const openVideo = async () => {
  const view = renderHook(() => useStudioMediaToken(client, PROJECT_ID));
  await passTime();
  return view;
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  client = createEngineClientMock();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("getRefreshDelayMs", () => {
  it.each([
    ["some minutes before the end", 4 * HOUR_MS, 4 * HOUR_MS - 5 * MINUTE_MS],
    ["earlier for a short-lived token", 10 * MINUTE_MS, 8 * MINUTE_MS],
    ["for the shortest token of the engine", MINUTE_MS, 48_000],
    ["never too soon", 1_000, MIN_REFRESH_DELAY_MS],
    ["later if the token looks expired", -HOUR_MS, UNKNOWN_EXPIRY_DELAY_MS],
    ["within the range of a timer", 1000 * HOUR_MS * 24, MAX_REFRESH_DELAY_MS],
  ])("refreshes %s", (_case, lifetimeMs, expected) => {
    const expiresAt = new Date(NOW + lifetimeMs).toISOString();

    expect(getRefreshDelayMs(expiresAt, NOW)).toBe(expected);
  });

  it("survives a date that it cannot read", () => {
    expect(getRefreshDelayMs("soon", NOW)).toBe(UNKNOWN_EXPIRY_DELAY_MS);
  });
});

describe("useStudioMediaToken", () => {
  it("mints a token and replaces it before it expires", async () => {
    mintTokens(4 * HOUR_MS);
    const { result } = await openVideo();
    expect(client.createMediaToken).toHaveBeenCalledExactlyOnceWith(
      PROJECT_ID,
      expect.anything(),
    );
    expect(result.current.mediaToken?.token).toBe("token-1");

    await passTime(4 * HOUR_MS - 5 * MINUTE_MS - 1);
    expect(result.current.mediaToken?.token).toBe("token-1");
    await passTime(1);

    expect(result.current.mediaToken?.token).toBe("token-2");
  });

  it.each([
    ["short-lived tokens", 1],
    ["a clock that is ahead of the engine", -HOUR_MS],
  ])("never asks in quick succession: %s", async (_case, lifetimeMs) => {
    mintTokens(lifetimeMs);
    await openVideo();

    await passTime(10 * MINUTE_MS);

    const maxCount = 1 + (10 * MINUTE_MS) / MIN_REFRESH_DELAY_MS;
    expect(client.createMediaToken.mock.calls.length).toBeGreaterThan(1);
    expect(client.createMediaToken.mock.calls.length).toBeLessThanOrEqual(
      maxCount,
    );
  });

  it("mints a new token on request, but only one at a time", async () => {
    mintTokens(HOUR_MS);
    const { result } = await openVideo();
    const { mediaToken } = result.current;

    act(() => {
      result.current.refresh();
      result.current.refresh();
    });
    await passTime();

    expect(client.createMediaToken).toHaveBeenCalledTimes(2);
    expect(result.current.mediaToken).not.toBe(mediaToken);
  });

  it("returns a new object even for an equal token", async () => {
    // Two tokens of the same second are equal; the video still has to be loaded again.
    const token = { token: "same", expiresAt: isoAfter(HOUR_MS) };
    client.createMediaToken.mockResolvedValue(token);
    const { result } = await openVideo();
    const { mediaToken } = result.current;

    act(() => result.current.refresh());
    await passTime();

    expect(result.current.mediaToken).toEqual(mediaToken);
    expect(result.current.mediaToken).not.toBe(mediaToken);
  });

  it("keeps the last token when a request fails and tries again later", async () => {
    mintTokens(HOUR_MS);
    const { result } = await openVideo();
    client.createMediaToken.mockRejectedValueOnce(
      new Error("Cannot reach it."),
    );

    act(() => result.current.refresh());
    await passTime();
    expect(result.current).toMatchObject({
      mediaToken: { token: "token-1" },
      errorMessage: "Cannot reach it.",
    });

    await passTime(RETRY_DELAY_MS);
    expect(result.current).toMatchObject({
      mediaToken: { token: "token-2" },
      errorMessage: null,
    });
  });

  it("ignores the late answer of a request that was given up", async () => {
    mintTokens(HOUR_MS);
    let answerLate: (token: StudioMediaToken) => void = () => {};
    client.createMediaToken.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answerLate = resolve;
        }),
    );
    // In strict mode, React closes everything once and opens it again.
    const { result } = renderHook(
      () => useStudioMediaToken(client, PROJECT_ID),
      { wrapper: StrictMode },
    );
    await passTime();
    expect(client.createMediaToken).toHaveBeenCalledTimes(2);

    answerLate({ token: "late", expiresAt: isoAfter(HOUR_MS) });
    await passTime();

    expect(result.current.mediaToken?.token).toBe("token-1");
  });

  it("stops when the video is closed", async () => {
    client.createMediaToken.mockImplementation(() => new Promise(() => {}));
    const { unmount } = await openVideo();

    unmount();

    const [, options] = client.createMediaToken.mock.calls[0];
    expect(options?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

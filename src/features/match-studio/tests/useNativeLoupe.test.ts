import { act, renderHook } from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { useNativeLoupe } from "../hooks/useNativeLoupe";
import { useStudioMediaToken } from "../hooks/useStudioMediaToken";
import {
  StudioEngineError,
  type StudioEngineErrorKind,
} from "../services/studioEngineError";
import type { StudioNativeCropResult } from "../types/studioEngineTypes";
import {
  createEngineClientMock,
  createNativeCrop,
  PROJECT_ID,
  type EngineClientMock,
} from "./fixtures/studioFixtures";

const BOX = { x: 0.4, y: 0.4, w: 0.2, h: 0.2 };
const OTHER_BOX = { ...BOX, x: 0.1 };

let client: EngineClientMock;
let tokenCount: number;
const createObjectURL = vi.fn<typeof URL.createObjectURL>();
const revokeObjectURL = vi.fn<typeof URL.revokeObjectURL>();

const createError = (kind: StudioEngineErrorKind): StudioEngineError =>
  new StudioEngineError(`Failed: ${kind}.`, kind);

/** Requests that wait until the test answers them. */
const holdRequests = () => {
  const requests: {
    signal: AbortSignal | undefined;
    answer: (crop: StudioNativeCropResult) => Promise<void>;
    fail: (err: Error) => Promise<void>;
  }[] = [];
  client.fetchNativeCrop.mockImplementation(
    (_projectId, _token, _crop, options) =>
      new Promise((resolve, reject) => {
        requests.push({
          signal: options?.signal,
          answer: (crop) => act(async () => resolve(crop)),
          fail: (err) => act(async () => reject(err)),
        });
      }),
  );
  return requests;
};

/** Renders the Loupe with the real media token beside a paused video at 42.5 seconds. */
const renderLoupe = async () => {
  const video = document.createElement("video");
  const isPaused = vi.spyOn(video, "paused", "get").mockReturnValue(true);
  const videoRef = { current: video };
  const readTimeSec = () => 42.5;
  const { result, rerender, unmount } = renderHook(
    ({ isPlaying }) =>
      useNativeLoupe(
        client,
        PROJECT_ID,
        useStudioMediaToken(client, PROJECT_ID),
        { isPlaying, videoRef, readTimeSec },
      ),
    { initialProps: { isPlaying: false } },
  );
  await act(async () => {});
  return {
    get: () => result.current,
    capture: (box = BOX, timeSec?: number) =>
      act(async () => result.current.capture(box, timeSec)),
    retry: () => act(async () => result.current.retry()),
    clear: () => act(async () => result.current.clear()),
    play: () => {
      isPaused.mockReturnValue(false);
      rerender({ isPlaying: true });
    },
    isPaused,
    unmount,
  };
};

const getTokens = () =>
  client.fetchNativeCrop.mock.calls.map(([, token]) => token);

beforeEach(() => {
  client = createEngineClientMock();
  tokenCount = 0;
  client.createMediaToken.mockImplementation(() => {
    tokenCount += 1;
    return Promise.resolve({
      token: `token-${tokenCount}`,
      expiresAt: "2099-01-01T00:00:00Z",
    });
  });
  let urlCount = 0;
  createObjectURL.mockReset().mockImplementation(() => {
    urlCount += 1;
    return `blob:crop-${urlCount}`;
  });
  revokeObjectURL.mockReset();
  vi.stubGlobal(
    "URL",
    Object.assign(URL, { createObjectURL, revokeObjectURL }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useNativeLoupe: requests", () => {
  it("shows a region of the frame in native resolution", async () => {
    const requests = holdRequests();
    const loupe = await renderLoupe();
    expect(loupe.get()).toMatchObject({ isAvailable: true, status: "idle" });

    await loupe.capture();
    expect(loupe.get()).toMatchObject({
      status: "loading",
      region: { box: BOX, videoTimeSec: 42.5 },
      image: null,
    });
    expect(client.fetchNativeCrop).toHaveBeenCalledExactlyOnceWith(
      PROJECT_ID,
      "token-1",
      { ...BOX, videoTimeSec: 42.5, maxOutputSize: 2048 },
      { signal: expect.any(AbortSignal) },
    );
    await requests[0].answer(createNativeCrop());

    expect(loupe.get()).toMatchObject({
      status: "ready",
      image: {
        url: "blob:crop-1",
        sourceOffsetSec: 12.5,
        periodNumber: 1,
        nativeCropRect: [768, 432, 768, 432],
      },
    });
  });

  it("shows another moment than the current one on demand", async () => {
    const loupe = await renderLoupe();

    await loupe.capture(BOX, 99);

    expect(client.fetchNativeCrop.mock.lastCall?.[2]).toMatchObject({
      videoTimeSec: 99,
    });
  });

  it("stops the request for an older region", async () => {
    const requests = holdRequests();
    const loupe = await renderLoupe();
    await loupe.capture();

    await loupe.capture(OTHER_BOX);
    expect(requests[0].signal?.aborted).toBe(true);
    await requests[0].answer(createNativeCrop());
    expect(loupe.get().status).toBe("loading");
    await requests[1].answer(createNativeCrop({ periodNumber: 2 }));

    expect(loupe.get()).toMatchObject({
      region: { box: OTHER_BOX },
      image: { periodNumber: 2 },
    });
    expect(createObjectURL).toHaveBeenCalledTimes(1);
  });
});

describe("useNativeLoupe: playback", () => {
  it("requests nothing while the video plays", async () => {
    const loupe = await renderLoupe();
    loupe.play();

    await loupe.capture();
    await loupe.retry();

    expect(loupe.get()).toMatchObject({ isAvailable: false, status: "idle" });
    expect(client.fetchNativeCrop).not.toHaveBeenCalled();
  });

  it("requests nothing if the video has just started", async () => {
    const loupe = await renderLoupe();
    // The state of the player follows a moment later.
    loupe.isPaused.mockReturnValue(false);

    await loupe.capture();

    expect(loupe.get().isAvailable).toBe(true);
    expect(client.fetchNativeCrop).not.toHaveBeenCalled();
  });

  it("stops a running request as soon as the video plays", async () => {
    const requests = holdRequests();
    const loupe = await renderLoupe();
    await loupe.capture();

    loupe.play();
    expect(requests[0].signal?.aborted).toBe(true);
    expect(loupe.get()).toMatchObject({ status: "idle", region: null });
    await requests[0].answer(createNativeCrop());

    expect(loupe.get().status).toBe("idle");
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("keeps an image that is shown already", async () => {
    const loupe = await renderLoupe();
    await loupe.capture();

    loupe.play();

    expect(loupe.get()).toMatchObject({ status: "ready", isAvailable: false });
  });
});

describe("useNativeLoupe: failures", () => {
  it("replaces an expired token once and repeats the request", async () => {
    client.fetchNativeCrop.mockRejectedValueOnce(createError("auth"));
    const loupe = await renderLoupe();

    await loupe.capture();

    expect(getTokens()).toEqual(["token-1", "token-2"]);
    expect(loupe.get().status).toBe("ready");
  });

  it("gives up when a new token is refused as well, until somebody asks again", async () => {
    client.fetchNativeCrop
      .mockRejectedValueOnce(createError("auth"))
      .mockRejectedValueOnce(createError("auth"));
    const loupe = await renderLoupe();

    await loupe.capture();
    expect(getTokens()).toEqual(["token-1", "token-2"]);
    expect(loupe.get()).toMatchObject({
      status: "failed",
      errorMessage: "The local engine gave no access to the original video.",
    });
    await loupe.retry();

    expect(getTokens()).toEqual(["token-1", "token-2", "token-2"]);
    expect(loupe.get().status).toBe("ready");
  });

  it("explains that it cannot get a new token", async () => {
    client.fetchNativeCrop.mockRejectedValueOnce(createError("auth"));
    const loupe = await renderLoupe();
    client.createMediaToken.mockRejectedValue(new Error("Cannot reach it."));

    await loupe.capture();

    expect(getTokens()).toEqual(["token-1"]);
    expect(loupe.get()).toMatchObject({
      status: "failed",
      errorMessage: "Cannot reach it.",
    });
  });

  it("asks for a token with every attempt until there is one", async () => {
    client.createMediaToken
      .mockRejectedValueOnce(new Error("Cannot reach it."))
      .mockRejectedValueOnce(new Error("Cannot reach it."));
    const loupe = await renderLoupe();

    await loupe.capture();
    expect(loupe.get()).toMatchObject({
      status: "failed",
      errorMessage: "Cannot reach it.",
    });
    // Going on to another event asks for nothing.
    await loupe.clear();
    expect(client.createMediaToken).toHaveBeenCalledTimes(2);
    await loupe.capture();

    expect(client.createMediaToken).toHaveBeenCalledTimes(3);
    expect(getTokens()).toEqual(["token-1"]);
    expect(loupe.get().status).toBe("ready");
  });

  it.each<[string, Error, string]>([
    [
      "a busy engine",
      createError("unavailable"),
      "The local engine is busy with other crops. Try again in a moment.",
    ],
    ["a missing clip", createError("not_found"), "Failed: not_found."],
    ["a lost connection", createError("network"), "Failed: network."],
    ["a broken answer", new Error("Broken image."), "Broken image."],
  ])("explains %s and tries again", async (_name, err, message) => {
    client.fetchNativeCrop.mockRejectedValueOnce(err);
    const loupe = await renderLoupe();

    await loupe.capture();
    expect(loupe.get()).toMatchObject({
      status: "failed",
      errorMessage: message,
      region: { box: BOX },
    });
    await loupe.retry();

    expect(loupe.get()).toMatchObject({ status: "ready", errorMessage: null });
    expect(getTokens()).toEqual(["token-1", "token-1"]);
  });
});

describe("useNativeLoupe: memory", () => {
  it("releases every image that is not shown any more", async () => {
    const loupe = await renderLoupe();
    await loupe.capture();
    expect(revokeObjectURL).not.toHaveBeenCalled();

    await loupe.capture(OTHER_BOX);
    expect(revokeObjectURL.mock.calls).toEqual([["blob:crop-1"]]);
    await loupe.clear();

    expect(revokeObjectURL.mock.calls).toEqual([
      ["blob:crop-1"],
      ["blob:crop-2"],
    ]);
    expect(loupe.get()).toMatchObject({ status: "idle", image: null });
  });

  it("stops and releases everything when it is closed", async () => {
    const loupe = await renderLoupe();
    await loupe.capture();
    loupe.unmount();
    expect(revokeObjectURL.mock.calls).toEqual([["blob:crop-1"]]);

    const requests = holdRequests();
    const other = await renderLoupe();
    await other.capture();
    other.unmount();

    expect(requests[0].signal?.aborted).toBe(true);
    await requests[0].fail(createError("network"));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
  });
});

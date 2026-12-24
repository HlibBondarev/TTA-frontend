import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStudioConnection } from "../hooks/useStudioConnection";
import {
  createStudioEngineClient,
  type EngineReachability,
} from "../services/studioEngineClient";
import { StudioEngineError } from "../services/studioEngineError";
import {
  loadStudioConnection,
  saveStudioConnection,
} from "../utils/studioConnectionStorage";
import {
  createEngineClientMock,
  type EngineClientMock,
} from "./fixtures/studioFixtures";

vi.mock("../services/studioEngineClient", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../services/studioEngineClient")
  >()),
  createStudioEngineClient: vi.fn(),
}));

const URL_ITEM = "tta-match-studio-engine-url";
const KEY_ITEM = "tta-match-studio-api-key";
const TEST_KEY = "test-key";
const STORED_CONNECTION = {
  baseUrl: "http://127.0.0.1:8000",
  apiKey: TEST_KEY,
  isKeyRemembered: false,
};
const PING_INTERVAL_MS = 15000;

let client: EngineClientMock;

/** Lets pending answers arrive and runs the timers of the given time. */
const passTime = (milliseconds = 0) =>
  act(() => vi.advanceTimersByTimeAsync(milliseconds));

const reportReachability = (reachability: EngineReachability): void => {
  const onReachability = vi
    .mocked(createStudioEngineClient)
    .mock.calls.at(-1)?.[1];
  act(() => onReachability?.(reachability));
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  saveStudioConnection(STORED_CONNECTION);
  client = createEngineClientMock();
  vi.mocked(createStudioEngineClient).mockReset().mockReturnValue(client);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useStudioConnection", () => {
  it("checks the stored connection at once", async () => {
    const { result } = renderHook(() => useStudioConnection());

    expect(result.current).toMatchObject({
      status: "checking",
      statusMessage: "Checking the connection to the local engine.",
      connection: STORED_CONNECTION,
    });
    await passTime();

    expect(result.current).toMatchObject({
      status: "connected",
      statusMessage: "Connected to engine 0.1.0.",
    });
  });

  it("asks for a key when another tab has chosen another engine", async () => {
    localStorage.setItem(URL_ITEM, "http://127.0.0.1:9000");
    const { result } = renderHook(() => useStudioConnection());

    await passTime();

    expect(result.current).toMatchObject({
      status: "auth_error",
      connection: { baseUrl: "http://127.0.0.1:9000", apiKey: "" },
    });
    expect(client.listProjects).not.toHaveBeenCalled();
  });

  it("asks for a key when none is stored", async () => {
    sessionStorage.clear();
    const { result } = renderHook(() => useStudioConnection());

    await passTime();

    expect(result.current.status).toBe("auth_error");
    expect(client.listProjects).not.toHaveBeenCalled();
  });

  it("keeps watching with the light health check only", async () => {
    const { result } = renderHook(() => useStudioConnection());
    await passTime();
    expect(client.listProjects).toHaveBeenCalledTimes(1);

    await passTime(PING_INTERVAL_MS);
    expect(client.getHealth).toHaveBeenCalledTimes(2);
    expect(client.listProjects).toHaveBeenCalledTimes(1);

    client.getHealth.mockRejectedValue(
      new StudioEngineError("Cannot reach the engine.", "network"),
    );
    await passTime(PING_INTERVAL_MS);

    expect(result.current).toMatchObject({
      status: "disconnected",
      statusMessage: "Cannot reach the engine.",
    });
  });

  it("trusts another request that is answered before the first check", () => {
    client.getHealth.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useStudioConnection());

    reportReachability("connected");

    expect(result.current.status).toBe("connected");
  });

  it("follows the outcome of the other requests between two pings", async () => {
    const { result } = renderHook(() => useStudioConnection());
    await passTime();

    reportReachability("auth_error");
    expect(result.current.status).toBe("auth_error");

    reportReachability("connected");
    expect(result.current.status).toBe("connected");
  });

  it("checks the key again after it was refused", async () => {
    const { result } = renderHook(() => useStudioConnection());
    await passTime();
    reportReachability("auth_error");

    await passTime(PING_INTERVAL_MS);

    expect(client.listProjects).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe("connected");
  });

  it("uses and stores new settings", async () => {
    const { result } = renderHook(() => useStudioConnection());
    await passTime();
    const connection = {
      baseUrl: "http://127.0.0.1:9000",
      apiKey: "other-key",
      isKeyRemembered: true,
    };

    act(() => result.current.saveConnection(connection));

    expect(result.current.connection).toEqual(connection);
    expect(result.current.status).toBe("checking");
    expect(createStudioEngineClient).toHaveBeenLastCalledWith(
      connection,
      expect.any(Function),
    );
    expect(loadStudioConnection()).toEqual(connection);
    await passTime();
    expect(result.current.status).toBe("connected");
  });

  it("ignores a check of the previous settings", async () => {
    const answers: (() => void)[] = [];
    client.getHealth.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          answers.push(() => reject(new Error("Old engine is gone.")));
        }),
    );
    const { result } = renderHook(() => useStudioConnection());

    act(() =>
      result.current.saveConnection({
        baseUrl: "http://127.0.0.1:9000",
        apiKey: TEST_KEY,
        isKeyRemembered: false,
      }),
    );
    await passTime();
    answers[0]();
    await passTime();

    expect(result.current.status).toBe("connected");
  });

  it("forgets the key everywhere", async () => {
    localStorage.setItem(KEY_ITEM, sessionStorage.getItem(KEY_ITEM) ?? "");
    const { result } = renderHook(() => useStudioConnection());
    await passTime();

    act(() => result.current.clearApiKey());
    await passTime();

    expect(result.current.connection).toMatchObject({
      apiKey: "",
      isKeyRemembered: false,
    });
    expect(sessionStorage.getItem(KEY_ITEM)).toBeNull();
    expect(localStorage.getItem(KEY_ITEM)).toBeNull();
    expect(result.current.status).toBe("auth_error");
  });

  it("stops watching when Match Studio is closed", async () => {
    const { unmount } = renderHook(() => useStudioConnection());
    await passTime();

    unmount();
    await passTime(PING_INTERVAL_MS * 3);

    expect(client.getHealth).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearStoredApiKey,
  getDefaultEngineUrl,
  isValidApiKey,
  loadStudioConnection,
  normalizeEngineUrl,
  saveStudioConnection,
} from "../utils/studioConnectionStorage";

const URL_ITEM = "tta-match-studio-engine-url";
const KEY_ITEM = "tta-match-studio-api-key";
const ENGINE_URL = "http://127.0.0.1:9000";
const TEST_KEY = "test-key";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("normalizeEngineUrl", () => {
  it.each([
    ["http://127.0.0.1:8000", "http://127.0.0.1:8000"],
    ["  https://engine.local/// ", "https://engine.local"],
    ["http://localhost:8000/engine/", "http://localhost:8000/engine"],
    ["http://localhost:8000/?debug=1#top", "http://localhost:8000"],
  ])("cleans %j", (value, expected) => {
    expect(normalizeEngineUrl(value)).toBe(expected);
  });

  it.each([
    "",
    "127.0.0.1:8000",
    "localhost",
    "ftp://127.0.0.1",
    "javascript:alert(1)",
    "http://user:pass@127.0.0.1:8000",
  ])("rejects %j", (value) => {
    expect(normalizeEngineUrl(value)).toBeNull();
  });
});

describe("isValidApiKey", () => {
  it.each([
    ["", true],
    ["abc-123_XYZ", true],
    ["ключ", false],
    ["line\nbreak", false],
  ])("checks %j: %s", (apiKey, expected) => {
    expect(isValidApiKey(apiKey)).toBe(expected);
  });
});

describe("getDefaultEngineUrl", () => {
  it("uses the configured address without its trailing slash", () => {
    vi.stubEnv("VITE_STUDIO_API_URL", "https://studio.local:8443/");

    expect(getDefaultEngineUrl()).toBe("https://studio.local:8443");
  });

  it.each([undefined, "", "not a url"])(
    "falls back to the local engine for %j",
    (configuredUrl) => {
      vi.stubEnv("VITE_STUDIO_API_URL", configuredUrl);

      expect(getDefaultEngineUrl()).toBe("http://127.0.0.1:8000");
    },
  );
});

describe("saved connection", () => {
  it("starts with the default address and without a key", () => {
    expect(loadStudioConnection()).toEqual({
      baseUrl: "http://127.0.0.1:8000",
      apiKey: "",
      isKeyRemembered: false,
    });
  });

  it("never takes the key from the build configuration", () => {
    vi.stubEnv("VITE_STUDIO_API_KEY", "bundled-key");
    vi.stubEnv("VITE_INTERNAL_API_KEY", "bundled-key");

    expect(loadStudioConnection().apiKey).toBe("");
  });

  it("keeps the key only for the session by default", () => {
    const connection = {
      baseUrl: ENGINE_URL,
      apiKey: TEST_KEY,
      isKeyRemembered: false,
    };

    saveStudioConnection(connection);

    expect(localStorage.getItem(URL_ITEM)).toBe(ENGINE_URL);
    expect(sessionStorage.getItem(KEY_ITEM)).toBe(TEST_KEY);
    expect(localStorage.getItem(KEY_ITEM)).toBeNull();
    expect(loadStudioConnection()).toEqual(connection);
  });

  it("remembers the key on the device only when asked to", () => {
    const connection = {
      baseUrl: ENGINE_URL,
      apiKey: TEST_KEY,
      isKeyRemembered: true,
    };

    saveStudioConnection(connection);

    expect(localStorage.getItem(KEY_ITEM)).toBe(TEST_KEY);
    expect(sessionStorage.getItem(KEY_ITEM)).toBeNull();
    expect(loadStudioConnection()).toEqual(connection);
  });

  it("forgets the remembered key when the choice is taken back", () => {
    saveStudioConnection({
      baseUrl: ENGINE_URL,
      apiKey: TEST_KEY,
      isKeyRemembered: true,
    });

    saveStudioConnection({
      baseUrl: ENGINE_URL,
      apiKey: TEST_KEY,
      isKeyRemembered: false,
    });

    expect(localStorage.getItem(KEY_ITEM)).toBeNull();
    expect(sessionStorage.getItem(KEY_ITEM)).toBe(TEST_KEY);
  });

  it("clears the key from both storages and keeps the address", () => {
    localStorage.setItem(URL_ITEM, ENGINE_URL);
    localStorage.setItem(KEY_ITEM, TEST_KEY);
    sessionStorage.setItem(KEY_ITEM, TEST_KEY);

    clearStoredApiKey();

    expect(loadStudioConnection()).toEqual({
      baseUrl: ENGINE_URL,
      apiKey: "",
      isKeyRemembered: false,
    });
  });

  it("ignores a stored address that is no longer valid", () => {
    localStorage.setItem(URL_ITEM, "javascript:alert(1)");

    expect(loadStudioConnection().baseUrl).toBe("http://127.0.0.1:8000");
  });

  it("works without a usable browser storage and never logs the key", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const blocked = () => {
      throw new Error("Storage is blocked.");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);

    saveStudioConnection({
      baseUrl: ENGINE_URL,
      apiKey: TEST_KEY,
      isKeyRemembered: true,
    });

    expect(loadStudioConnection().apiKey).toBe("");
    expect(warnSpy).toHaveBeenCalled();
    expect(JSON.stringify(warnSpy.mock.calls)).not.toContain(TEST_KEY);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearStoredApiKey,
  getDefaultEngineUrl,
  INVALID_ENGINE_URL_MESSAGE,
  isValidApiKey,
  loadStudioConnection,
  normalizeEngineUrl,
  saveStudioConnection,
} from "../utils/studioConnectionStorage";

const URL_ITEM = "tta-match-studio-engine-url";
const KEY_ITEM = "tta-match-studio-api-key";
const ENGINE_URL = "http://127.0.0.1:9000";
const OTHER_ENGINE_URL = "https://engine.example.com";
const TEST_KEY = "test-key";
const OTHER_KEY = "other-test-key";

/** The stored form of a key: it always names the engine it belongs to. */
const createKeyItem = (apiKey = TEST_KEY, baseUrl = ENGINE_URL): string =>
  JSON.stringify({ apiKey, baseUrl });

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
    ["http://[::1]:8000/", "http://[::1]:8000"],
    ["https://engine.example.com:8443/", "https://engine.example.com:8443"],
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

  it.each([
    "engine.example.com",
    "192.0.2.20",
    "localhost.example.com",
    "127.0.0.1.example.com",
  ])("accepts the remote host %s only with encryption", (host) => {
    expect(normalizeEngineUrl(`http://${host}:8000`)).toBeNull();
    expect(normalizeEngineUrl(`https://${host}:8000`)).toBe(
      `https://${host}:8000`,
    );
  });

  it("explains which addresses are allowed", () => {
    expect(INVALID_ENGINE_URL_MESSAGE).toMatch(
      /http:\/\/ for a local loopback address .* or https:\/\/ for a remote one/,
    );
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

  it.each([undefined, "", "not a url", "http://engine.example.com:8000"])(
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
    expect(sessionStorage.getItem(KEY_ITEM)).toBe(createKeyItem());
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

    expect(localStorage.getItem(KEY_ITEM)).toBe(createKeyItem());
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
    expect(sessionStorage.getItem(KEY_ITEM)).toBe(createKeyItem());
  });

  it("does not offer the session key after another tab chose another engine", () => {
    saveStudioConnection({
      baseUrl: ENGINE_URL,
      apiKey: TEST_KEY,
      isKeyRemembered: false,
    });

    // Another tab shares only the localStorage.
    localStorage.setItem(URL_ITEM, OTHER_ENGINE_URL);

    expect(loadStudioConnection()).toEqual({
      baseUrl: OTHER_ENGINE_URL,
      apiKey: "",
      isKeyRemembered: false,
    });

    localStorage.setItem(URL_ITEM, ENGINE_URL);
    expect(loadStudioConnection().apiKey).toBe(TEST_KEY);
  });

  it("uses the key that another tab has remembered for its engine", () => {
    localStorage.setItem(URL_ITEM, OTHER_ENGINE_URL);
    localStorage.setItem(KEY_ITEM, createKeyItem(OTHER_KEY, OTHER_ENGINE_URL));
    sessionStorage.setItem(KEY_ITEM, createKeyItem());

    expect(loadStudioConnection()).toEqual({
      baseUrl: OTHER_ENGINE_URL,
      apiKey: OTHER_KEY,
      isKeyRemembered: true,
    });
  });

  it("does not offer a remembered key to another engine", () => {
    localStorage.setItem(URL_ITEM, OTHER_ENGINE_URL);
    localStorage.setItem(KEY_ITEM, createKeyItem());

    expect(loadStudioConnection()).toMatchObject({
      apiKey: "",
      isKeyRemembered: false,
    });
  });

  it("finds the key again when the address was saved with a trailing slash", () => {
    saveStudioConnection({
      baseUrl: `${ENGINE_URL}/`,
      apiKey: TEST_KEY,
      isKeyRemembered: false,
    });

    expect(loadStudioConnection()).toMatchObject({
      baseUrl: ENGINE_URL,
      apiKey: TEST_KEY,
    });
  });

  it.each([
    TEST_KEY,
    "null",
    JSON.stringify({ apiKey: TEST_KEY }),
    JSON.stringify({ apiKey: 42, baseUrl: ENGINE_URL }),
  ])("ignores the unusable stored key %j without logging it", (item) => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    localStorage.setItem(URL_ITEM, ENGINE_URL);
    sessionStorage.setItem(KEY_ITEM, item);

    expect(loadStudioConnection().apiKey).toBe("");
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("clears the key from both storages and keeps the address", () => {
    localStorage.setItem(URL_ITEM, ENGINE_URL);
    localStorage.setItem(KEY_ITEM, createKeyItem());
    sessionStorage.setItem(KEY_ITEM, createKeyItem());

    clearStoredApiKey();

    expect(localStorage.getItem(KEY_ITEM)).toBeNull();
    expect(sessionStorage.getItem(KEY_ITEM)).toBeNull();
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

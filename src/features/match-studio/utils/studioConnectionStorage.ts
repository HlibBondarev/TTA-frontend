/** Connection to the local engine. The API key is entered by the user and stays in this browser. */
export interface StudioConnection {
  baseUrl: string;
  apiKey: string;
  /** Whether the key is kept in `localStorage`; otherwise it lasts until the tab is closed. */
  isKeyRemembered: boolean;
}

type StorageArea = "localStorage" | "sessionStorage";

const LOCAL_ENGINE_URL = "http://127.0.0.1:8000";
const ENGINE_URL_ITEM = "tta-match-studio-engine-url";
const API_KEY_ITEM = "tta-match-studio-api-key";
const HTTP_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:"]);
/** Browsers refuse other characters in a header value. */
const HEADER_VALUE_PATTERN = /^[\x20-\x7E]*$/;

export const INVALID_ENGINE_URL_MESSAGE = `Enter a full http:// or https:// address, for example ${LOCAL_ENGINE_URL}.`;
export const INVALID_API_KEY_MESSAGE =
  "The API key may contain only Latin letters, digits and common symbols.";

const warnAboutStorage = (err: unknown): void => {
  console.warn("Match Studio settings cannot use the browser storage:", err);
};

/** Browsers may block the storage or run out of quota; the settings then last until a reload. */
const readItem = (area: StorageArea, name: string): string | null => {
  try {
    return globalThis[area].getItem(name);
  } catch (err) {
    warnAboutStorage(err);
    return null;
  }
};

/** Stores a value, or removes the item when the value is empty. */
const writeItem = (area: StorageArea, name: string, value: string): void => {
  try {
    if (value) {
      globalThis[area].setItem(name, value);
    } else {
      globalThis[area].removeItem(name);
    }
  } catch (err) {
    warnAboutStorage(err);
  }
};

const parseUrl = (value: string): URL | null => {
  try {
    return new URL(value.trim());
  } catch {
    return null;
  }
};

const trimTrailingSlashes = (value: string): string => {
  let end = value.length;
  while (value[end - 1] === "/") end -= 1;
  return value.slice(0, end);
};

/**
 * Validates an engine address and strips trailing slashes, query and hash.
 * Returns `null` unless it is an `http:` or `https:` URL without embedded credentials.
 */
export const normalizeEngineUrl = (value: string): string | null => {
  const url = parseUrl(value);
  if (!url || !HTTP_PROTOCOLS.has(url.protocol)) return null;
  if (url.username || url.password) return null;
  return trimTrailingSlashes(`${url.origin}${url.pathname}`);
};

/** Tells whether the key can be sent as a header value. */
export const isValidApiKey = (apiKey: string): boolean =>
  HEADER_VALUE_PATTERN.test(apiKey);

/** Address used until the user saves another one; `VITE_STUDIO_API_URL` is not a secret. */
export const getDefaultEngineUrl = (): string => {
  const configuredUrl: unknown = import.meta.env.VITE_STUDIO_API_URL;
  if (typeof configuredUrl !== "string") return LOCAL_ENGINE_URL;
  return normalizeEngineUrl(configuredUrl) ?? LOCAL_ENGINE_URL;
};

export const loadStudioConnection = (): StudioConnection => {
  const storedUrl = readItem("localStorage", ENGINE_URL_ITEM);
  const baseUrl = normalizeEngineUrl(storedUrl ?? "") ?? getDefaultEngineUrl();

  const sessionKey = readItem("sessionStorage", API_KEY_ITEM);
  if (sessionKey) {
    return { baseUrl, apiKey: sessionKey, isKeyRemembered: false };
  }
  const rememberedKey = readItem("localStorage", API_KEY_ITEM) ?? "";
  return {
    baseUrl,
    apiKey: rememberedKey,
    isKeyRemembered: rememberedKey !== "",
  };
};

/** Removes the key from every storage of this browser. */
export const clearStoredApiKey = (): void => {
  writeItem("sessionStorage", API_KEY_ITEM, "");
  writeItem("localStorage", API_KEY_ITEM, "");
};

/** Saves the address for good, and the key in the storage that the user has chosen. */
export const saveStudioConnection = (connection: StudioConnection): void => {
  writeItem("localStorage", ENGINE_URL_ITEM, connection.baseUrl);
  // The key must not outlive the choice: an earlier copy in the other storage goes first.
  clearStoredApiKey();
  writeItem(
    connection.isKeyRemembered ? "localStorage" : "sessionStorage",
    API_KEY_ITEM,
    connection.apiKey,
  );
};

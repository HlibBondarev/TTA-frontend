/** Connection to the local engine. The API key is entered by the user and stays in this browser. */
export interface StudioConnection {
  baseUrl: string;
  apiKey: string;
  /** Whether the key is kept in `localStorage`; otherwise it lasts until the tab is closed. */
  isKeyRemembered: boolean;
}

/**
 * Stored form of the key. Tabs share the address but not a session key, so every key names the
 * engine it was saved for and is never offered to another one.
 */
type StoredApiKey = Pick<StudioConnection, "apiKey" | "baseUrl">;

type StorageArea = "localStorage" | "sessionStorage";

const LOCAL_ENGINE_URL = "http://127.0.0.1:8000";
const ENGINE_URL_ITEM = "tta-match-studio-engine-url";
const API_KEY_ITEM = "tta-match-studio-api-key";
/** Hosts of this computer, as `URL.hostname` spells them. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  "localhost",
  "127.0.0.1",
  "[::1]",
]);
/** Browsers refuse other characters in a header value. */
const HEADER_VALUE_PATTERN = /^[\x20-\x7E]*$/;

export const INVALID_ENGINE_URL_MESSAGE =
  "Enter a full address: http:// for a local loopback address (localhost, 127.0.0.1 or [::1]) " +
  `or https:// for a remote one, for example ${LOCAL_ENGINE_URL}.`;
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

/** The API key must not cross a network unencrypted, so plain HTTP is only for this computer. */
const isSafeForApiKey = ({ protocol, hostname }: URL): boolean =>
  protocol === "https:" ||
  (protocol === "http:" && LOOPBACK_HOSTS.has(hostname));

/**
 * Validates an engine address and strips trailing slashes, query and hash.
 * Returns `null` unless it is an `https:` URL, or an `http:` URL of a loopback host, without
 * embedded credentials.
 */
export const normalizeEngineUrl = (value: string): string | null => {
  const url = parseUrl(value);
  if (!url || !isSafeForApiKey(url)) return null;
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

const isStoredApiKey = (value: unknown): value is StoredApiKey => {
  if (typeof value !== "object" || value === null) return false;
  const { apiKey, baseUrl }: { apiKey?: unknown; baseUrl?: unknown } = value;
  return typeof apiKey === "string" && typeof baseUrl === "string";
};

const parseStoredApiKey = (item: string): StoredApiKey | null => {
  try {
    const value: unknown = JSON.parse(item);
    return isStoredApiKey(value) ? value : null;
  } catch {
    // The message of a parse error quotes the item, so it must not reach the log.
    return null;
  }
};

/** Returns the key of a storage area, or an empty one unless it was saved for this engine. */
const readApiKey = (area: StorageArea, baseUrl: string): string => {
  const stored = parseStoredApiKey(readItem(area, API_KEY_ITEM) ?? "");
  return stored && normalizeEngineUrl(stored.baseUrl) === baseUrl
    ? stored.apiKey
    : "";
};

const serializeApiKey = ({ apiKey, baseUrl }: StoredApiKey): string =>
  apiKey ? JSON.stringify({ apiKey, baseUrl }) : "";

/** Loads the saved address with the key that belongs to it, if this browser has one. */
export const loadStudioConnection = (): StudioConnection => {
  const storedUrl = readItem("localStorage", ENGINE_URL_ITEM);
  const baseUrl = normalizeEngineUrl(storedUrl ?? "") ?? getDefaultEngineUrl();

  const sessionKey = readApiKey("sessionStorage", baseUrl);
  if (sessionKey) {
    return { baseUrl, apiKey: sessionKey, isKeyRemembered: false };
  }
  const rememberedKey = readApiKey("localStorage", baseUrl);
  return {
    baseUrl,
    apiKey: rememberedKey,
    isKeyRemembered: rememberedKey !== "",
  };
};

/** Removes the key, together with the address it is bound to, from every storage of this browser. */
export const clearStoredApiKey = (): void => {
  writeItem("sessionStorage", API_KEY_ITEM, "");
  writeItem("localStorage", API_KEY_ITEM, "");
};

/**
 * Tells whether another tab has removed the remembered key. The storage itself decides, because
 * saving a key again also removes the old one first.
 */
export const isRememberedKeyRemoved = ({ key }: StorageEvent): boolean =>
  (key === null || key === API_KEY_ITEM) &&
  readItem("localStorage", API_KEY_ITEM) === null;

/** Saves the address for good, and the key in the storage that the user has chosen. */
export const saveStudioConnection = (connection: StudioConnection): void => {
  writeItem("localStorage", ENGINE_URL_ITEM, connection.baseUrl);
  // The key must not outlive the choice: an earlier copy in the other storage goes first.
  clearStoredApiKey();
  writeItem(
    connection.isKeyRemembered ? "localStorage" : "sessionStorage",
    API_KEY_ITEM,
    serializeApiKey(connection),
  );
};

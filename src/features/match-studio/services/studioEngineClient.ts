import type {
  ProtocolParseRequest,
  ProtocolParseResponse,
  StudioAnalysisDraft,
  StudioAnalyzeRequest,
  StudioHealthResponse,
  StudioMediaToken,
  StudioProject,
  StudioProjectCreateRequest,
  StudioProjectPatchRequest,
  StudioProjectSummary,
  StudioReattributeRequest,
} from "../types/studioEngineTypes";
import type { StudioConnection } from "../utils/studioConnectionStorage";
import {
  createNetworkError,
  createResponseError,
  createTimeoutError,
  createUnexpectedAnswerError,
  StudioEngineError,
  type StudioEngineErrorKind,
} from "./studioEngineError";

const API_KEY_HEADER = "X-Internal-Api-Key";
const HEALTH_PATH = "/health";
const PROJECTS_PATH = "/v1/studio/projects";
const PROTOCOL_PARSE_PATH = "/v1/studio/protocol/parse";

const MS_PER_SECOND = 1000;
const HEALTH_TIMEOUT_MS = 5 * MS_PER_SECOND;
const DEFAULT_TIMEOUT_MS = 30 * MS_PER_SECOND;
/** Gemini Vision may need several attempts to read a sheet. */
export const PROTOCOL_PARSE_TIMEOUT_MS = 180 * MS_PER_SECOND;
/** A rescan sends the saved crops of all unresolved events to Gemini. */
export const CROP_RESCAN_TIMEOUT_MS = 180 * MS_PER_SECOND;

export interface StudioRequestOptions {
  signal?: AbortSignal;
}

/** What the last answer, or the lack of one, says about the connection. */
export type EngineReachability = "connected" | "auth_error" | "disconnected";

export interface StudioEngineClient {
  getHealth(options?: StudioRequestOptions): Promise<StudioHealthResponse>;
  listProjects(options?: StudioRequestOptions): Promise<StudioProjectSummary[]>;
  createProject(
    request: StudioProjectCreateRequest,
    options?: StudioRequestOptions,
  ): Promise<StudioProject>;
  getProject(
    projectId: string,
    options?: StudioRequestOptions,
  ): Promise<StudioProject>;
  updateProject(
    projectId: string,
    patch: StudioProjectPatchRequest,
    options?: StudioRequestOptions,
  ): Promise<StudioProject>;
  deleteProject(
    projectId: string,
    options?: StudioRequestOptions,
  ): Promise<void>;
  /** Reads a paper protocol with Gemini Vision; every call costs money. */
  parseProtocol(
    request: ProtocolParseRequest,
    options?: StudioRequestOptions,
  ): Promise<ProtocolParseResponse>;
  startStitch(
    projectId: string,
    options?: StudioRequestOptions,
  ): Promise<StudioProject>;
  cancelStitch(
    projectId: string,
    options?: StudioRequestOptions,
  ): Promise<void>;
  startAnalysis(
    projectId: string,
    request: StudioAnalyzeRequest,
    options?: StudioRequestOptions,
  ): Promise<StudioProject>;
  cancelAnalysis(
    projectId: string,
    options?: StudioRequestOptions,
  ): Promise<void>;
  getDraft(
    projectId: string,
    options?: StudioRequestOptions,
  ): Promise<StudioAnalysisDraft>;
  /** Finds the players of all events again; costs money only with `rescanUnresolvedCrops`. */
  reattribute(
    projectId: string,
    request: StudioReattributeRequest,
    options?: StudioRequestOptions,
  ): Promise<StudioAnalysisDraft>;
  createMediaToken(
    projectId: string,
    options?: StudioRequestOptions,
  ): Promise<StudioMediaToken>;
  /** Address for `<video src>`, which can send no header; it never contains the API key. */
  getReviewVideoUrl(projectId: string, token: string): string;
}

interface EngineRequest extends StudioRequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  path: string;
  body?: unknown;
  timeoutMs?: number;
}

const getProjectPath = (projectId: string, action = ""): string =>
  `${PROJECTS_PATH}/${encodeURIComponent(projectId)}${action}`;

const readJson = async (response: Response): Promise<unknown> => {
  const text = await response.text();
  return text ? JSON.parse(text) : undefined;
};

/** Error bodies are optional details, so an unreadable one never hides the status. */
const readErrorBody = async (response: Response): Promise<unknown> => {
  try {
    return await readJson(response);
  } catch {
    return undefined;
  }
};

const readAnswer = async (
  response: Response,
  baseUrl: string,
): Promise<unknown> => {
  if (!response.ok) {
    throw createResponseError(response.status, await readErrorBody(response));
  }
  try {
    return await readJson(response);
  } catch (err) {
    if (err instanceof SyntaxError) {
      throw createUnexpectedAnswerError(baseUrl, response.status);
    }
    throw err;
  }
};

/**
 * A conflict or a validation error comes from the Studio API after it has accepted the key. A 404,
 * 500 or 503 may as well come from an engine whose Studio API does not work.
 */
const REACHABILITY_BY_KIND: Readonly<
  Partial<Record<StudioEngineErrorKind, EngineReachability>>
> = {
  auth: "auth_error",
  network: "disconnected",
  conflict: "connected",
  validation: "connected",
};

/** Tells what a failed request says about the connection; `null` when it says nothing. */
export const getReachability = (err: unknown): EngineReachability | null =>
  err instanceof StudioEngineError
    ? (REACHABILITY_BY_KIND[err.kind] ?? null)
    : null;

/** Sends one request; it ends with the caller's signal or after its own timeout. */
const sendRequest = async (
  baseUrl: string,
  headers: Record<string, string>,
  request: EngineRequest,
): Promise<unknown> => {
  const { signal, timeoutMs = DEFAULT_TIMEOUT_MS, body } = request;
  signal?.throwIfAborted();

  const controller = new AbortController();
  const forwardAbort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", forwardAbort, { once: true });
  let hasTimedOut = false;
  const timer = setTimeout(() => {
    hasTimedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(`${baseUrl}${request.path}`, {
      method: request.method ?? "GET",
      headers:
        body === undefined
          ? headers
          : { ...headers, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      // A redirect would take the API key and the body to another address.
      redirect: "error",
      signal: controller.signal,
    });
    return await readAnswer(response, baseUrl);
  } catch (err) {
    // A cancelled read of an error body still ends with a status error, so the signal goes first.
    signal?.throwIfAborted();
    if (err instanceof StudioEngineError) throw err;
    throw hasTimedOut
      ? createTimeoutError(timeoutMs)
      : createNetworkError(baseUrl);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", forwardAbort);
  }
};

/**
 * Creates a client of the local `video-analyzer` service.
 *
 * Failures are reported as `StudioEngineError` with a message for the user. A request that the
 * caller aborts rejects with the abort reason instead. The API key is only ever sent as a header.
 *
 * @param connection - Address and API key of the service.
 * @param onReachability - Called after an authenticated request with what it says about the
 *   connection, if it says anything.
 */
export const createStudioEngineClient = (
  connection: Pick<StudioConnection, "baseUrl" | "apiKey">,
  onReachability?: (reachability: EngineReachability) => void,
): StudioEngineClient => {
  const { baseUrl, apiKey } = connection;

  const request = async <T>(engineRequest: EngineRequest): Promise<T> => {
    try {
      const answer = await sendRequest(
        baseUrl,
        { [API_KEY_HEADER]: apiKey },
        engineRequest,
      );
      onReachability?.("connected");
      return answer as T;
    } catch (err) {
      const reachability = getReachability(err);
      if (reachability) onReachability?.(reachability);
      throw err;
    }
  };

  return {
    getHealth: async (options) =>
      (await sendRequest(
        baseUrl,
        {},
        { path: HEALTH_PATH, timeoutMs: HEALTH_TIMEOUT_MS, ...options },
      )) as StudioHealthResponse,

    listProjects: (options) => request({ path: PROJECTS_PATH, ...options }),

    createProject: (body, options) =>
      request({ method: "POST", path: PROJECTS_PATH, body, ...options }),

    getProject: (projectId, options) =>
      request({ path: getProjectPath(projectId), ...options }),

    updateProject: (projectId, body, options) =>
      request({
        method: "PATCH",
        path: getProjectPath(projectId),
        body,
        ...options,
      }),

    deleteProject: (projectId, options) =>
      request({
        method: "DELETE",
        path: getProjectPath(projectId),
        ...options,
      }),

    parseProtocol: (body, options) =>
      request({
        method: "POST",
        path: PROTOCOL_PARSE_PATH,
        body,
        timeoutMs: PROTOCOL_PARSE_TIMEOUT_MS,
        ...options,
      }),

    startStitch: (projectId, options) =>
      request({
        method: "POST",
        path: getProjectPath(projectId, "/stitch"),
        ...options,
      }),

    cancelStitch: (projectId, options) =>
      request({
        method: "DELETE",
        path: getProjectPath(projectId, "/stitch"),
        ...options,
      }),

    startAnalysis: (projectId, body, options) =>
      request({
        method: "POST",
        path: getProjectPath(projectId, "/analyze"),
        body,
        ...options,
      }),

    cancelAnalysis: (projectId, options) =>
      request({
        method: "DELETE",
        path: getProjectPath(projectId, "/analyze"),
        ...options,
      }),

    getDraft: (projectId, options) =>
      request({ path: getProjectPath(projectId, "/draft"), ...options }),

    reattribute: (projectId, body, options) =>
      request({
        method: "POST",
        path: getProjectPath(projectId, "/reattribute"),
        body,
        timeoutMs: body.rescanUnresolvedCrops
          ? CROP_RESCAN_TIMEOUT_MS
          : DEFAULT_TIMEOUT_MS,
        ...options,
      }),

    createMediaToken: (projectId, options) =>
      request({
        method: "POST",
        path: getProjectPath(projectId, "/media-token"),
        ...options,
      }),

    getReviewVideoUrl: (projectId, token) =>
      `${baseUrl}${getProjectPath(projectId, "/review-video")}?token=${encodeURIComponent(token)}`,
  };
};

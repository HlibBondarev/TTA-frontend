/** Command that starts the engine with its default address. */
export const ENGINE_LAUNCH_COMMAND =
  "tta-video-analyzer serve --host 127.0.0.1 --port 8000";

export type StudioEngineErrorKind =
  | "auth"
  | "conflict"
  | "not_found"
  | "validation"
  | "unavailable"
  | "server"
  | "network"
  | "timeout";

/** Failure of a request to the local engine; the message is ready to be shown to the user. */
export class StudioEngineError extends Error {
  readonly kind: StudioEngineErrorKind;
  /** HTTP status, or `null` when the engine did not answer. */
  readonly status: number | null;

  constructor(
    message: string,
    kind: StudioEngineErrorKind,
    status: number | null = null,
  ) {
    super(message);
    this.name = "StudioEngineError";
    this.kind = kind;
    this.status = status;
  }
}

/** Entry of the compact FastAPI validation errors (`detail` of a 422 response). */
interface ValidationErrorEntry {
  loc?: (string | number)[];
  msg?: string;
}

const MAX_LISTED_ERRORS = 3;
const REQUEST_BODY_LOCATION = "body";
const VALUE_ERROR_PREFIX = "Value error, ";

const KIND_BY_STATUS: Readonly<Record<number, StudioEngineErrorKind>> = {
  401: "auth",
  404: "not_found",
  409: "conflict",
  422: "validation",
  503: "unavailable",
};

const HINT_BY_KIND: Readonly<Partial<Record<StudioEngineErrorKind, string>>> = {
  auth: "Open Local Engine Settings and enter the INTERNAL_API_KEY of the local service.",
  conflict:
    "If a job of this project is still running, wait for it or cancel it, then try again.",
  unavailable:
    "Check the configuration of the local service, for example its GEMINI_API_KEY, and try again.",
};

const isLocationPart = (part: unknown): part is string | number =>
  typeof part === "string" || typeof part === "number";

const isValidationEntry = (entry: unknown): entry is ValidationErrorEntry => {
  if (typeof entry !== "object" || entry === null) return false;
  const { loc = [], msg = "" }: { loc?: unknown; msg?: unknown } = entry;
  return (
    Array.isArray(loc) && loc.every(isLocationPart) && typeof msg === "string"
  );
};

/** `["body", "periodClips", 0, "localPath"]` becomes `periodClips[0].localPath`. */
const formatLocation = (location: readonly (string | number)[]): string =>
  location
    .filter((part, index) => index > 0 || part !== REQUEST_BODY_LOCATION)
    .map((part) => (typeof part === "number" ? `[${part}]` : `.${part}`))
    .join("")
    .replace(/^\./, "");

const formatValidationEntry = ({
  loc = [],
  msg = "invalid value",
}: ValidationErrorEntry): string => {
  const location = formatLocation(loc);
  const message = msg.replace(VALUE_ERROR_PREFIX, "");
  return location ? `${location}: ${message}` : message;
};

/** Returns an empty text for a malformed list, so that the caller names the status instead. */
const formatValidationErrors = (entries: readonly unknown[]): string => {
  if (!entries.every(isValidationEntry)) return "";
  const listed = entries
    .slice(0, MAX_LISTED_ERRORS)
    .map((entry) => formatValidationEntry(entry))
    .join("; ");
  const hiddenCount = entries.length - MAX_LISTED_ERRORS;
  return hiddenCount > 0 ? `${listed}; and ${hiddenCount} more` : listed;
};

/** Reads the `detail` of a FastAPI error body: a string or a list of validation errors. */
export const describeErrorDetail = (body: unknown): string => {
  if (typeof body !== "object" || body === null || !("detail" in body)) {
    return "";
  }
  const { detail } = body;
  if (typeof detail === "string") return detail.trim();
  return Array.isArray(detail) ? formatValidationErrors(detail) : "";
};

const endSentence = (text: string): string =>
  /[.!?]$/.test(text) ? text : `${text}.`;

/** Builds the error of a response with a failure status from its parsed body. */
export const createResponseError = (
  status: number,
  body: unknown,
): StudioEngineError => {
  const kind = KIND_BY_STATUS[status] ?? "server";
  const detail =
    describeErrorDetail(body) || `The local engine answered with HTTP ${status}`;
  const hint = HINT_BY_KIND[kind];
  const message = [endSentence(detail), hint].filter(Boolean).join(" ");
  return new StudioEngineError(message, kind, status);
};

/** Browsers report a stopped service and a CORS rejection the same way, so name both causes. */
export const createNetworkError = (baseUrl: string): StudioEngineError =>
  new StudioEngineError(
    `Cannot reach the local engine at ${baseUrl}. Check that the service is running ` +
      `(${ENGINE_LAUNCH_COMMAND}) and that its STUDIO_ALLOWED_ORIGINS setting includes ` +
      `${globalThis.location.origin}.`,
    "network",
  );

export const createTimeoutError = (timeoutMs: number): StudioEngineError =>
  new StudioEngineError(
    `The local engine did not answer within ${Math.round(timeoutMs / 1000)} seconds. Try again.`,
    "timeout",
  );

/** A successful answer that is no JSON comes from another program on the same address. */
export const createUnexpectedAnswerError = (
  baseUrl: string,
  status: number,
): StudioEngineError =>
  new StudioEngineError(
    `The service at ${baseUrl} did not answer like the Match Studio engine. Check the engine ` +
      "address in Local Engine Settings.",
    "server",
    status,
  );

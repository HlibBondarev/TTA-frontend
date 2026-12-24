import { getErrorMessage } from "../../tournaments/utils/tournamentHelpers";
import type { StudioHealthResponse } from "../types/studioEngineTypes";
import {
  getReachability,
  type EngineReachability,
  type StudioEngineClient,
} from "./studioEngineClient";

export interface EngineCheckResult {
  reachability: EngineReachability;
  message: string;
}

export interface EngineCheckOptions {
  hasApiKey: boolean;
  /** Skips the authenticated request while the engine is known to accept the key. */
  isKeyAccepted?: boolean;
  signal: AbortSignal;
}

const MISSING_KEY_MESSAGE =
  "The local engine is running. Enter its API key in Local Engine Settings.";
const CHECK_FAILED_MESSAGE = "The connection check failed.";

const describeHealth = ({
  version,
  geminiConfigured,
}: StudioHealthResponse): string =>
  geminiConfigured
    ? `Connected to engine ${version}.`
    : `Connected to engine ${version}. Its GEMINI_API_KEY is not configured, so protocol scans ` +
      "and the analysis are not available.";

/**
 * Finds out whether the engine runs and accepts the API key. The health endpoint needs no key, so
 * only a request to a studio endpoint can tell whether the key is right. Failures never reject.
 */
export const checkStudioEngine = async (
  client: StudioEngineClient,
  { hasApiKey, isKeyAccepted = false, signal }: EngineCheckOptions,
): Promise<EngineCheckResult> => {
  let message: string;
  try {
    message = describeHealth(await client.getHealth({ signal }));
  } catch (err) {
    return {
      reachability: "disconnected",
      message: getErrorMessage(err, CHECK_FAILED_MESSAGE),
    };
  }
  if (!hasApiKey) {
    return { reachability: "auth_error", message: MISSING_KEY_MESSAGE };
  }
  if (isKeyAccepted) return { reachability: "connected", message };
  try {
    await client.listProjects({ signal });
    return { reachability: "connected", message };
  } catch (err) {
    return {
      // Only a listed project proves that the key and the Studio API work.
      reachability:
        getReachability(err) === "auth_error" ? "auth_error" : "disconnected",
      message: getErrorMessage(err, CHECK_FAILED_MESSAGE),
    };
  }
};

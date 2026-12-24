import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  createStudioEngineClient,
  type EngineReachability,
  type StudioEngineClient,
} from "../services/studioEngineClient";
import { checkStudioEngine } from "../services/studioEngineCheck";
import {
  clearStoredApiKey,
  isRememberedKeyRemoved,
  saveStudioConnection,
  type StudioConnection,
} from "../utils/studioConnectionStorage";
import { useConnectionReport } from "./useConnectionReport";

const PING_INTERVAL_MS = 15000;
const CHECKING_MESSAGE = "Checking the connection to the local engine.";

export type EngineConnectionStatus = "checking" | EngineReachability;

export interface UseStudioConnectionResult {
  connection: StudioConnection;
  client: StudioEngineClient;
  status: EngineConnectionStatus;
  statusMessage: string;
  saveConnection: (connection: StudioConnection) => void;
  clearApiKey: () => void;
}

const withoutApiKey = (connection: StudioConnection): StudioConnection => ({
  ...connection,
  apiKey: "",
  isKeyRemembered: false,
});

/**
 * Holds the connection to the local engine and watches it: a light ping runs in the background and
 * every authenticated request reports its outcome as well.
 */
export function useStudioConnection(): UseStudioConnectionResult {
  const { connection, report, changeConnection, reportRequest, beginCheck } =
    useConnectionReport();
  const status = report?.reachability ?? "checking";
  const statusRef = useRef<EngineConnectionStatus>(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  const client = useMemo(
    () =>
      createStudioEngineClient(connection, (reachability) =>
        reportRequest(connection, reachability),
      ),
    [connection, reportRequest],
  );

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const ping = async () => {
      const isKeyAccepted = statusRef.current === "connected";
      const finishCheck = beginCheck(connection, isKeyAccepted);
      const result = await checkStudioEngine(client, {
        hasApiKey: connection.apiKey !== "",
        isKeyAccepted,
        signal,
      });
      if (signal.aborted) return;
      finishCheck(result);
      timer = setTimeout(() => void ping(), PING_INTERVAL_MS);
    };

    void ping();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [client, connection, beginCheck]);

  const saveConnection = useCallback(
    (next: StudioConnection) => {
      saveStudioConnection(next);
      changeConnection(() => next);
    },
    [changeConnection],
  );

  const clearApiKey = useCallback(() => {
    clearStoredApiKey();
    changeConnection(withoutApiKey);
  }, [changeConnection]);

  // Clearing a remembered key in one tab withdraws it from the others as well.
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (!isRememberedKeyRemoved(event)) return;
      changeConnection((active) =>
        active.isKeyRemembered ? withoutApiKey(active) : active,
      );
    };
    globalThis.addEventListener("storage", handleStorage);
    return () => globalThis.removeEventListener("storage", handleStorage);
  }, [changeConnection]);

  return {
    connection,
    client,
    status,
    statusMessage: report ? report.message : CHECKING_MESSAGE,
    saveConnection,
    clearApiKey,
  };
}

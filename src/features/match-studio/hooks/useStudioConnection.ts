import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createStudioEngineClient,
  type EngineReachability,
  type StudioEngineClient,
} from "../services/studioEngineClient";
import {
  checkStudioEngine,
  type EngineCheckResult,
} from "../services/studioEngineCheck";
import {
  clearStoredApiKey,
  loadStudioConnection,
  saveStudioConnection,
  type StudioConnection,
} from "../utils/studioConnectionStorage";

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

interface ConnectionReport extends EngineCheckResult {
  connection: StudioConnection;
}

/**
 * Holds the connection to the local engine and watches it: a light ping runs in the background and
 * every authenticated request reports its outcome as well.
 */
export function useStudioConnection(): UseStudioConnectionResult {
  const [connection, setConnection] = useState(loadStudioConnection);
  const [report, setReport] = useState<ConnectionReport | null>(null);

  // A report about earlier settings says nothing about the current ones.
  const current = report?.connection === connection ? report : null;
  const status = current?.reachability ?? "checking";
  const statusRef = useRef<EngineConnectionStatus>(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  const client = useMemo(
    () =>
      createStudioEngineClient(connection, (reachability) =>
        setReport((previous) =>
          previous?.connection === connection &&
          previous.reachability === reachability
            ? previous
            : { connection, reachability, message: "" },
        ),
      ),
    [connection],
  );

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const ping = async () => {
      const result = await checkStudioEngine(client, {
        hasApiKey: connection.apiKey !== "",
        isKeyAccepted: statusRef.current === "connected",
        signal,
      });
      if (signal.aborted) return;
      setReport({ connection, ...result });
      timer = setTimeout(() => void ping(), PING_INTERVAL_MS);
    };

    void ping();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [client, connection]);

  const saveConnection = useCallback((next: StudioConnection) => {
    saveStudioConnection(next);
    setConnection(next);
  }, []);

  const clearApiKey = useCallback(() => {
    clearStoredApiKey();
    setConnection((previous) => ({
      ...previous,
      apiKey: "",
      isKeyRemembered: false,
    }));
  }, []);

  return {
    connection,
    client,
    status,
    statusMessage: current ? current.message : CHECKING_MESSAGE,
    saveConnection,
    clearApiKey,
  };
}

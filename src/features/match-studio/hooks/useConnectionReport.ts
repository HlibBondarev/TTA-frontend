import { useCallback, useRef, useState } from "react";
import type { EngineCheckResult } from "../services/studioEngineCheck";
import type { EngineReachability } from "../services/studioEngineClient";
import {
  loadStudioConnection,
  type StudioConnection,
} from "../utils/studioConnectionStorage";

interface ConnectionReport extends EngineCheckResult {
  connection: StudioConnection;
}

/** Keeps the active connection and the latest news about it, whichever request brings them. */
export function useConnectionReport() {
  const [connection, setConnection] = useState(loadStudioConnection);
  const [report, setReport] = useState<ConnectionReport | null>(null);
  const activeConnectionRef = useRef(connection);
  // Grows with every report of another request, so a slower health check notices it.
  const reportVersionRef = useRef(0);

  /** Replaces the active connection by what `update` makes of it. */
  const changeConnection = useCallback(
    (update: (active: StudioConnection) => StudioConnection) => {
      const next = update(activeConnectionRef.current);
      if (next === activeConnectionRef.current) return;
      activeConnectionRef.current = next;
      reportVersionRef.current += 1;
      setConnection(next);
    },
    [],
  );

  /** Takes over what an authenticated request says about the connection it was sent with. */
  const reportRequest = useCallback(
    (source: StudioConnection, reachability: EngineReachability) => {
      // A request of the previous settings may end after they were replaced.
      if (activeConnectionRef.current !== source) return;
      reportVersionRef.current += 1;
      setReport((previous) =>
        previous?.connection === source &&
        previous.reachability === reachability
          ? previous
          : { connection: source, reachability, message: "" },
      );
    },
    [],
  );

  /** Starts a check; the returned function takes over its result. */
  const beginCheck = useCallback(
    (source: StudioConnection, isKeyAccepted: boolean) => {
      const version = reportVersionRef.current;
      return (result: EngineCheckResult) => {
        // The health alone says nothing about a key that was refused in the meantime.
        const isOutdated =
          isKeyAccepted &&
          result.reachability === "connected" &&
          version !== reportVersionRef.current;
        if (!isOutdated) setReport({ connection: source, ...result });
      };
    },
    [],
  );

  return {
    connection,
    // A report about earlier settings says nothing about the current ones.
    report: report?.connection === connection ? report : null,
    changeConnection,
    reportRequest,
    beginCheck,
  };
}

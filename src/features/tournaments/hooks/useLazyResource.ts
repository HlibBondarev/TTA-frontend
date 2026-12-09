import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { getErrorMessage } from "../utils/tournamentHelpers";

export type LazyResourceStatus = "loading" | "success" | "error";

export interface LazyResourceEntry<T> {
  status: LazyResourceStatus;
  data?: T;
  error?: string;
}

export type LazyResourceEntries<T> = Readonly<
  Record<string, LazyResourceEntry<T>>
>;

export interface UseLazyResourceResult<T> {
  entries: LazyResourceEntries<T>;
  load: (key: string) => void;
}

/**
 * Lazily loads and caches keyed resources. A key is fetched at most once unless its previous
 * attempt failed; responses of superseded requests for the same key are ignored.
 */
export function useLazyResource<T>(
  loader: (key: string) => Promise<T>,
  errorFallback: string,
): UseLazyResourceResult<T> {
  const [entries, setEntries] = useState<LazyResourceEntries<T>>({});
  const statusRef = useRef<Map<string, LazyResourceStatus>>(new Map());
  const requestIdsRef = useRef<Map<string, number>>(new Map());
  const loaderRef = useRef(loader);
  const errorFallbackRef = useRef(errorFallback);

  useLayoutEffect(() => {
    loaderRef.current = loader;
    errorFallbackRef.current = errorFallback;
  }, [loader, errorFallback]);

  const commit = useCallback((key: string, entry: LazyResourceEntry<T>) => {
    statusRef.current.set(key, entry.status);
    setEntries((prev) => ({ ...prev, [key]: entry }));
  }, []);

  const load = useCallback(
    (key: string) => {
      const currentStatus = statusRef.current.get(key);
      if (currentStatus === "loading" || currentStatus === "success") return;

      const requestId = (requestIdsRef.current.get(key) ?? 0) + 1;
      requestIdsRef.current.set(key, requestId);
      const isCurrent = () => requestIdsRef.current.get(key) === requestId;

      commit(key, { status: "loading" });
      loaderRef.current(key).then(
        (data) => {
          if (isCurrent()) commit(key, { status: "success", data });
        },
        (err: unknown) => {
          if (!isCurrent()) return;
          commit(key, {
            status: "error",
            error: getErrorMessage(err, errorFallbackRef.current),
          });
        },
      );
    },
    [commit],
  );

  return { entries, load };
}

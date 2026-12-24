import { useCallback, useEffect, useState } from "react";
import { getErrorMessage } from "../../tournaments/utils/tournamentHelpers";

type ResourceLoader<T> = (signal: AbortSignal) => Promise<T>;

interface ResourceResult<T> {
  load: ResourceLoader<T>;
  token: number;
  data: T | null;
  errorMessage: string | null;
}

export interface AsyncResource<T> {
  data: T | null;
  errorMessage: string | null;
  isLoading: boolean;
  reload: () => void;
}

/**
 * Loads data and ignores the answers of superseded requests.
 *
 * A new `load` function starts over with empty data, while `reload` keeps the last data until the
 * new answer arrives.
 *
 * @param load - Memoized loader, or `null` while there is nothing to load.
 * @param fallbackMessage - Shown when a failure has no message of its own.
 */
export function useAsyncResource<T>(
  load: ResourceLoader<T> | null,
  fallbackMessage: string,
): AsyncResource<T> {
  const [token, setToken] = useState(0);
  const [result, setResult] = useState<ResourceResult<T> | null>(null);

  useEffect(() => {
    if (!load) return;
    const controller = new AbortController();
    const settle = (data: T | null, errorMessage: string | null) => {
      if (controller.signal.aborted) return;
      setResult({ load, token, data, errorMessage });
    };
    load(controller.signal).then(
      (data) => settle(data, null),
      (err: unknown) => settle(null, getErrorMessage(err, fallbackMessage)),
    );
    return () => controller.abort();
  }, [load, token, fallbackMessage]);

  const reload = useCallback(() => setToken((current) => current + 1), []);

  const current = result?.load === load ? result : null;
  return {
    data: current?.data ?? null,
    errorMessage: current?.errorMessage ?? null,
    isLoading: load !== null && current?.token !== token,
    reload,
  };
}

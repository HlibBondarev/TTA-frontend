import { useEffect, useState } from "react";

/** A value that a component outside of the tree of its owner can follow. */
export interface LiveValue<T> {
  /** Both are made for `useSyncExternalStore`. */
  subscribe: (onChange: () => void) => () => void;
  getSnapshot: () => T;
}

interface LiveValueStore<T> extends LiveValue<T> {
  publish: (value: T) => void;
}

const createLiveValue = <T>(initialValue: T): LiveValueStore<T> => {
  let current = initialValue;
  const listeners = new Set<() => void>();
  return {
    subscribe: (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    getSnapshot: () => current,
    publish: (value) => {
      current = value;
      for (const onChange of listeners) onChange();
    },
  };
};

/**
 * Lets a dialog follow a value. A dialog of `useStudioDialog` is rendered only once by its owner,
 * so it would otherwise keep the value that it was opened with.
 */
export function useLiveValue<T>(value: T): LiveValue<T> {
  const [store] = useState(() => createLiveValue(value));
  useEffect(() => store.publish(value), [store, value]);
  return store;
}

/** Access to the browser storage, which may be blocked or run out of quota. */

export type StorageArea = "localStorage" | "sessionStorage";

const warnAboutStorage = (err: unknown): void => {
  console.warn("Match Studio cannot use the browser storage:", err);
};

/** Reads an item; `null` if there is none or if the storage cannot be used. */
export const readItem = (area: StorageArea, name: string): string | null => {
  try {
    return globalThis[area].getItem(name);
  } catch (err) {
    warnAboutStorage(err);
    return null;
  }
};

/**
 * Stores a value, or removes the item when the value is empty.
 *
 * @returns Whether the storage has taken the change.
 */
export const writeItem = (
  area: StorageArea,
  name: string,
  value: string,
): boolean => {
  try {
    if (value) {
      globalThis[area].setItem(name, value);
    } else {
      globalThis[area].removeItem(name);
    }
    return true;
  } catch (err) {
    warnAboutStorage(err);
    return false;
  }
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** Compares two JSON values by content; the order of object keys does not matter. */
export const isDeepEqual = (first: unknown, second: unknown): boolean => {
  if (Object.is(first, second)) return true;
  if (!isObject(first) || !isObject(second)) return false;
  if (Array.isArray(first) !== Array.isArray(second)) return false;

  const keys = Object.keys(first);
  return (
    keys.length === Object.keys(second).length &&
    keys.every(
      (key) => Object.hasOwn(second, key) && isDeepEqual(first[key], second[key]),
    )
  );
};

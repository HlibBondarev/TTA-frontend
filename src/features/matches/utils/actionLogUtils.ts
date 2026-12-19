import type { ActionEntry } from "../store/matchSlice";

/**
 * Keeps only the actions recorded in the given period.
 * The input order (newest first) is preserved.
 */
export const filterActionsByPeriod = (
  actions: ActionEntry[],
  periodNumber: number,
): ActionEntry[] => actions.filter((a) => a.periodNumber === periodNumber);

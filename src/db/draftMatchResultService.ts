import { db, type MatchLookup } from "./ttaDatabase";

/** Result fields of a match as recorded on the backend. */
export type DraftMatchResultFields = Pick<
  MatchLookup,
  "homeScore" | "guestScore" | "temperature"
> & {
  /** Omit it if it is not known, so the stored location stays as it is. */
  reviewVideoUrl?: MatchLookup["reviewVideoUrl"];
};

/**
 * Mirrors a match result that is recorded on the backend into the local draft
 * record of the active tracking session, so a later finalization attempt skips
 * `PUT /Matches/{matchId}/result`. The record stays an active local draft
 * (`isLocalDraft: true`) until finalization purges it.
 *
 * Best effort: the backend already holds the result, so a failed local write is
 * logged and never rethrown.
 */
export const persistDraftMatchResult = async (
  matchId: string,
  result: DraftMatchResultFields,
): Promise<void> => {
  if (typeof db.matches?.update !== "function") return;

  const { reviewVideoUrl } = result;
  try {
    await db.matches.update(matchId, {
      homeScore: result.homeScore,
      guestScore: result.guestScore,
      temperature: result.temperature,
      isLocalDraft: true,
      ...(reviewVideoUrl !== undefined && { reviewVideoUrl }),
    });
  } catch (err) {
    console.warn("Failed to persist the recorded match result locally:", err);
  }
};

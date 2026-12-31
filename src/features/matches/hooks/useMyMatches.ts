import { useCallback, useEffect, useRef, useState } from "react";
import { db } from "../../../db/ttaDatabase";
import {
  EMPTY_SPORT_CONFIG_SVGS,
  loadTournamentSportConfigSvgs,
  type SportConfigSvgs,
} from "../../../db/sportConfigSvgService";
import { isActiveLocalDraft } from "../../../services/hydrationService";
import { userMatchService } from "../../../services/userMatchService";
import {
  findRemainingTrackedTeamId,
  getReportTeamContext,
  groupFinalizedMatches,
  LOAD_MATCHES_FAILED_ERROR,
  removeTrackedTeamFromMatches,
  resolveErrorMessage,
  toCachedMatchRecord,
  UNTRACK_BLOCKED_BY_DRAFT_ERROR,
  UNTRACK_FAILED_ERROR,
  type GroupedTrackedMatch,
  type ReportTeamContext,
} from "../utils/myMatchesHelpers";

/** Props of the `MatchReportModal` opened from a match card. */
export interface MatchReportContext extends ReportTeamContext, SportConfigSvgs {
  matchId: string;
  reviewVideoUrl: string | null;
}

export interface MyMatchesState {
  matches: GroupedTrackedMatch[];
  isLoading: boolean;
  errorMessage: string | null;
  /** Matches with an untrack request in flight. */
  untrackingMatchIds: ReadonlySet<string>;
  activeReport: MatchReportContext | null;
  openReport: (match: GroupedTrackedMatch) => Promise<void>;
  closeReport: () => void;
  untrackTeam: (match: GroupedTrackedMatch, teamId: string) => Promise<void>;
}

/**
 * Caches finalized matches (one record per match) in IndexedDB inside a single
 * read-write transaction, never overwriting an active local draft.
 */
const cacheFinalizedMatches = async (
  matches: readonly GroupedTrackedMatch[],
): Promise<void> => {
  if (matches.length === 0) return;

  await db.transaction("rw", db.matches, async () => {
    const existingRecords = await db.matches.bulkGet(
      matches.map((match) => match.id),
    );

    const records = matches.flatMap((match, index) => {
      const existing = existingRecords[index];
      return isActiveLocalDraft(existing)
        ? []
        : [toCachedMatchRecord(match, existing)];
    });

    if (records.length > 0) {
      await db.matches.bulkPut(records);
    }
  });
};

/**
 * Updates the cached match after a team was untracked: the record keeps the
 * remaining tracked team, or is deleted once no tracked team remains. An active
 * local draft is never touched.
 */
const syncLocalMatchAfterUntrack = async (
  matchId: string,
  remainingTeamId: string | undefined,
): Promise<void> => {
  await db.transaction("rw", db.matches, async () => {
    const current = await db.matches.get(matchId);
    if (isActiveLocalDraft(current)) return;

    if (remainingTeamId) {
      await db.matches.update(matchId, { trackedTeamId: remainingTeamId });
    } else {
      await db.matches.delete(matchId);
    }
  });
};

const hasActiveLocalDraft = async (matchId: string): Promise<boolean> =>
  isActiveLocalDraft(await db.matches.get(matchId));

const loadReportSvgs = async (
  match: GroupedTrackedMatch,
): Promise<SportConfigSvgs> => {
  try {
    const tournamentId =
      match.tournamentId || (await db.matches.get(match.id))?.tournamentId;
    return await loadTournamentSportConfigSvgs(tournamentId);
  } catch (err) {
    console.error("Failed to load sport config SVGs for report:", err);
    return { ...EMPTY_SPORT_CONFIG_SVGS };
  }
};

/**
 * Loads the user's finalized tracked matches (grouped per match), caches them
 * locally and exposes the report and untrack workflows of `MyMatchesView`.
 */
export const useMyMatches = (): MyMatchesState => {
  const [matches, setMatches] = useState<GroupedTrackedMatch[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [untrackingMatchIds, setUntrackingMatchIds] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const [activeReport, setActiveReport] = useState<MatchReportContext | null>(
    null,
  );

  const reportRequestIdRef = useRef(0);
  const inFlightUntracksRef = useRef(new Set<string>());
  const isMountedRef = useRef(true);
  const matchesRef = useRef(matches);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    matchesRef.current = matches;
  }, [matches]);

  useEffect(() => {
    let isMounted = true;

    const fetchTrackedMatches = async () => {
      try {
        const rows = await userMatchService.getCatchedMatches();
        if (!isMounted) return;

        const groupedMatches = groupFinalizedMatches(rows);
        setMatches(groupedMatches);
        await cacheFinalizedMatches(groupedMatches).catch((dbErr: unknown) => {
          console.error("Failed to sync matches to IndexedDB:", dbErr);
        });
      } catch (err) {
        if (isMounted) {
          setErrorMessage(resolveErrorMessage(err, LOAD_MATCHES_FAILED_ERROR));
        }
      } finally {
        if (isMounted) setIsLoading(false);
      }
    };

    void fetchTrackedMatches();

    return () => {
      isMounted = false;
    };
  }, []);

  const openReport = useCallback(async (match: GroupedTrackedMatch) => {
    const teamContext = getReportTeamContext(match);
    if (!teamContext) return;

    const requestId = ++reportRequestIdRef.current;
    const svgs = await loadReportSvgs(match);
    if (requestId !== reportRequestIdRef.current) return;

    setActiveReport({
      matchId: match.id,
      reviewVideoUrl: match.reviewVideoUrl ?? null,
      ...teamContext,
      ...svgs,
    });
  }, []);

  const closeReport = useCallback(() => setActiveReport(null), []);

  const setUntrackInFlight = useCallback(
    (matchId: string, isInFlight: boolean) => {
      const inFlight = inFlightUntracksRef.current;
      if (isInFlight) {
        inFlight.add(matchId);
      } else {
        inFlight.delete(matchId);
      }
      if (isMountedRef.current) setUntrackingMatchIds(new Set(inFlight));
    },
    [],
  );

  const showErrorIfMounted = useCallback((message: string) => {
    if (isMountedRef.current) setErrorMessage(message);
  }, []);

  const untrackTeam = useCallback(
    async (match: GroupedTrackedMatch, teamId: string) => {
      if (inFlightUntracksRef.current.has(match.id)) return;
      setErrorMessage(null);
      setUntrackInFlight(match.id, true);

      try {
        if (await hasActiveLocalDraft(match.id)) {
          showErrorIfMounted(UNTRACK_BLOCKED_BY_DRAFT_ERROR);
          return;
        }

        await userMatchService.uncatchMatch(match.id, teamId);
        // Resolve the remaining team from the latest list, not the (possibly
        // stale) match captured when the untrack was requested.
        const remainingTeamId = findRemainingTrackedTeamId(
          matchesRef.current,
          match,
          teamId,
        );
        if (isMountedRef.current) {
          setMatches((prev) =>
            removeTrackedTeamFromMatches(prev, match.id, teamId),
          );
        }

        await syncLocalMatchAfterUntrack(match.id, remainingTeamId).catch(
          (dbErr: unknown) => {
            console.error("Failed to update untracked match locally:", dbErr);
          },
        );
      } catch (err) {
        showErrorIfMounted(resolveErrorMessage(err, UNTRACK_FAILED_ERROR));
      } finally {
        setUntrackInFlight(match.id, false);
      }
    },
    [setUntrackInFlight, showErrorIfMounted],
  );

  return {
    matches,
    isLoading,
    errorMessage,
    untrackingMatchIds,
    activeReport,
    openReport,
    closeReport,
    untrackTeam,
  };
};

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SportLookup } from "../../../db/ttaDatabase";
import { sportService } from "../../../services/sportService";
import { studioBackendService } from "../../../services/studioBackendService";
import {
  tournamentService,
  type MatchWithDetailsResponse,
  type TournamentResponse,
} from "../../../services/tournamentService";
import {
  ALL_SPORTS_FILTER,
  getErrorMessage,
} from "../../tournaments/utils/tournamentHelpers";
import type { StudioEngineClient } from "../services/studioEngineClient";
import type { MatchStudioSnapshotResponse } from "../types/studioEngineTypes";
import {
  buildCreateRequest,
  getDefaultMode,
  getSidesWithLineup,
  type ProjectModeChoice,
} from "../utils/projectModeUtils";
import { useAsyncResource, type AsyncResource } from "./useAsyncResource";

const CREATE_ERROR = "Failed to create the project.";

export interface ProjectSelection {
  sportId: string;
  tournamentId: string;
  matchId: string;
}

const NO_SELECTION: ProjectSelection = {
  sportId: ALL_SPORTS_FILTER,
  tournamentId: "",
  matchId: "",
};

export interface UseProjectCreatorResult {
  selection: ProjectSelection;
  sports: AsyncResource<SportLookup[]>;
  tournaments: AsyncResource<TournamentResponse[]>;
  matches: AsyncResource<MatchWithDetailsResponse[]>;
  snapshot: AsyncResource<MatchStudioSnapshotResponse>;
  /** Team mode of the new project; `null` without a snapshot or without any lineup. */
  modeChoice: ProjectModeChoice | null;
  isCreating: boolean;
  createError: string | null;
  selectSport: (sportId: string) => void;
  selectTournament: (tournamentId: string) => void;
  selectMatch: (matchId: string) => void;
  selectMode: (choice: ProjectModeChoice) => void;
  createProject: () => Promise<void>;
}

const loadSports = (): Promise<SportLookup[]> => sportService.getSports();

/**
 * Drives the choice of a match for a new project and creates it from the match snapshot.
 *
 * @param client - Client of the local engine that stores the project.
 * @param onCreated - Receives the id of the new project.
 */
export function useProjectCreator(
  client: StudioEngineClient,
  onCreated: (projectId: string) => void,
): UseProjectCreatorResult {
  const [selection, setSelection] = useState(NO_SELECTION);
  const [chosenMode, setChosenMode] = useState<ProjectModeChoice | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const { sportId, tournamentId, matchId } = selection;

  // A project that is created after the user has left must not open by itself.
  const visitRef = useRef<AbortController | null>(null);
  useEffect(() => {
    const visit = new AbortController();
    visitRef.current = visit;
    return () => visit.abort();
  }, [client]);

  const loadTournaments = useCallback(
    () => tournamentService.getTournaments(sportId),
    [sportId],
  );
  const loadMatches = useMemo(
    () =>
      tournamentId
        ? () => tournamentService.getTournamentMatches(tournamentId)
        : null,
    [tournamentId],
  );
  const loadSnapshot = useMemo(
    () =>
      matchId
        ? (signal: AbortSignal) =>
            studioBackendService.getStudioSnapshot(matchId, signal)
        : null,
    [matchId],
  );

  const sports = useAsyncResource(loadSports, "Failed to load sports.");
  const tournaments = useAsyncResource(
    loadTournaments,
    "Failed to load tournaments.",
  );
  const matches = useAsyncResource(loadMatches, "Failed to load matches.");
  const snapshot = useAsyncResource(
    loadSnapshot,
    "Failed to load the match snapshot.",
  );

  /** A change of one level makes the choices below it meaningless. */
  const select = (next: ProjectSelection) => {
    setSelection(next);
    setChosenMode(null);
    setCreateError(null);
  };

  const modeChoice = snapshot.data
    ? (chosenMode ?? getDefaultMode(getSidesWithLineup(snapshot.data)))
    : null;

  const createProject = async () => {
    const signal = visitRef.current?.signal;
    if (!snapshot.data || !modeChoice || !signal) return;
    setIsCreating(true);
    setCreateError(null);
    try {
      const project = await client.createProject(
        buildCreateRequest(snapshot.data, modeChoice),
        { signal },
      );
      if (!signal.aborted) onCreated(project.projectId);
    } catch (err) {
      if (!signal.aborted) setCreateError(getErrorMessage(err, CREATE_ERROR));
    } finally {
      setIsCreating(false);
    }
  };

  return {
    selection,
    sports,
    tournaments,
    matches,
    snapshot,
    modeChoice,
    isCreating,
    createError,
    selectSport: (nextId) => select({ ...NO_SELECTION, sportId: nextId }),
    selectTournament: (nextId) =>
      select({ sportId, tournamentId: nextId, matchId: "" }),
    selectMatch: (nextId) => select({ ...selection, matchId: nextId }),
    selectMode: setChosenMode,
    createProject,
  };
}

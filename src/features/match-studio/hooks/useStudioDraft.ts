import { useCallback, useEffect, useRef, useState } from "react";
import { getErrorMessage } from "../../tournaments/utils/tournamentHelpers";
import type { StudioEngineClient } from "../services/studioEngineClient";
import type {
  StudioAnalysisDraft,
  StudioProject,
} from "../types/studioEngineTypes";

const DRAFT_ERROR = "Failed to load the analysis draft.";

/** How many events of a draft have a confirmed player. */
export interface DraftResolution {
  revision: number;
  resolvedActorCount: number;
  unresolvedActorCount: number;
  warningCount: number;
}

/** What the last re-attribution has changed. */
export interface ResolutionDelta {
  before: DraftResolution;
  after: DraftResolution;
}

export interface UseStudioDraftResult {
  /** `null` until it is loaded, or if the project has none. */
  draft: StudioAnalysisDraft | null;
  delta: ResolutionDelta | null;
  /** Why the last attempt to load the draft failed; the previous draft stays available. */
  errorMessage: string | null;
  isLoading: boolean;
  /** Shows the draft that a re-attribution has returned. */
  applyDraft: (draft: StudioAnalysisDraft) => void;
  reload: () => void;
}

interface DraftState {
  draft: StudioAnalysisDraft | null;
  delta: ResolutionDelta | null;
}

export const getResolution = ({
  revision,
  diagnostics,
  offCameraSubstitutionWarnings,
}: StudioAnalysisDraft): DraftResolution => ({
  revision,
  resolvedActorCount: diagnostics.resolvedActorCount,
  unresolvedActorCount: diagnostics.unresolvedActorCount,
  warningCount: offCameraSubstitutionWarnings.length,
});

/** Takes over a newer draft; only two revisions of the same analysis can be compared. */
const replaceDraft = (
  current: DraftState,
  next: StudioAnalysisDraft,
): DraftState => {
  const { draft, delta } = current;
  if (draft?.draftId !== next.draftId) return { draft: next, delta: null };
  if (next.revision < draft.revision) return current;
  return {
    draft: next,
    delta:
      next.revision === draft.revision
        ? delta
        : { before: getResolution(draft), after: getResolution(next) },
  };
};

/**
 * Loads the analysis draft of a project and loads it again after a new analysis.
 *
 * Mount the component anew (`key`) for another project.
 *
 * @param isNeeded - A draft can be large, so it is only loaded for a step that works on it.
 */
export function useStudioDraft(
  client: StudioEngineClient,
  {
    projectId,
    analysisState,
  }: Pick<StudioProject, "projectId" | "analysisState">,
  isNeeded = true,
): UseStudioDraftResult {
  const { completedAt } = analysisState;
  const hasDraft = analysisState.hasDraft && isNeeded;
  // A queued, failed or cancelled analysis has no completion time, but the last draft still exists.
  const [lastCompletedAt, setLastCompletedAt] = useState(completedAt);
  if (completedAt !== null && completedAt !== lastCompletedAt) {
    setLastCompletedAt(completedAt);
  }
  const [reloadToken, setReloadToken] = useState(0);
  const [state, setState] = useState<DraftState>({ draft: null, delta: null });
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [settledRequest, setSettledRequest] = useState<string | null>(null);
  // A draft that a re-attribution returns is newer than the answer of a load that still runs.
  const versionRef = useRef(0);
  const request = `${reloadToken}/${lastCompletedAt}`;

  useEffect(() => {
    if (!hasDraft) return;
    const controller = new AbortController();
    const version = versionRef.current;
    const settle = (applyAnswer: () => void) => {
      if (controller.signal.aborted) return;
      if (versionRef.current === version) applyAnswer();
      setSettledRequest(request);
    };
    client.getDraft(projectId, { signal: controller.signal }).then(
      (draft) =>
        settle(() => {
          setState((current) => replaceDraft(current, draft));
          setErrorMessage(null);
        }),
      (err: unknown) =>
        settle(() => setErrorMessage(getErrorMessage(err, DRAFT_ERROR))),
    );
    return () => controller.abort();
  }, [client, projectId, hasDraft, request]);

  const applyDraft = useCallback((draft: StudioAnalysisDraft) => {
    versionRef.current += 1;
    setState((current) => replaceDraft(current, draft));
    setErrorMessage(null);
  }, []);

  const reload = useCallback(
    () => setReloadToken((current) => current + 1),
    [],
  );

  return {
    draft: hasDraft ? state.draft : null,
    delta: hasDraft ? state.delta : null,
    errorMessage: hasDraft ? errorMessage : null,
    isLoading: hasDraft && settledRequest !== request,
    applyDraft,
    reload,
  };
}

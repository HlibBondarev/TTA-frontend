import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getErrorMessage } from "../../tournaments/utils/tournamentHelpers";
import type { StudioEngineClient } from "../services/studioEngineClient";
import {
  StudioEngineError,
  type StudioEngineErrorKind,
} from "../services/studioEngineError";
import type {
  StudioAnalyzeRequest,
  StudioProject,
} from "../types/studioEngineTypes";
import {
  dropSavedEdits,
  getChangedFields,
  type StudioProjectEdits,
} from "../utils/projectEditUtils";
import { isJobActive } from "../utils/studioFormatUtils";

const POLL_INTERVAL_MS = 2000;
const SYNC_ERROR = "Failed to load the project.";
const ACTION_ERROR = "The local engine could not complete the action.";

export type StudioProjectAction =
  | "save"
  | "startStitch"
  | "cancelStitch"
  | "startAnalysis"
  | "cancelAnalysis";

export interface StudioActionFailure {
  action: StudioProjectAction;
  message: string;
}

export interface UseStudioProjectResult {
  /** The saved project with the unsaved edits on top; `null` until it is loaded. */
  project: StudioProject | null;
  /** Whether there are unsaved edits, or a save whose outcome is still open. */
  isDirty: boolean;
  /** Why the last attempt to read the project failed; polling goes on. */
  syncError: string | null;
  pendingAction: StudioProjectAction | null;
  failure: StudioActionFailure | null;
  edit: (changes: StudioProjectEdits) => void;
  reload: () => void;
  save: () => Promise<void>;
  startStitch: () => Promise<void>;
  cancelStitch: () => Promise<void>;
  startAnalysis: (request: StudioAnalyzeRequest) => Promise<void>;
  cancelAnalysis: () => Promise<void>;
}

const hasActiveJob = (project: StudioProject | null): boolean =>
  project !== null &&
  (isJobActive(project.stitchState) || isJobActive(project.analysisState));

/** Failures after which the engine may hold another state than the one shown. */
const UNCERTAIN_KINDS: ReadonlySet<StudioEngineErrorKind> = new Set([
  "conflict",
  "network",
  "timeout",
  "server",
]);

/**
 * Tells whether the project must be read again: either its state has changed, e.g. a job has just
 * ended, or the answer got lost although the engine may have accepted the action.
 */
const isOutcomeUncertain = (err: unknown): boolean =>
  !(err instanceof StudioEngineError) || UNCERTAIN_KINDS.has(err.kind);

/**
 * Keeps an open project in step with the local engine. While a stitch or an analysis is active the
 * project is polled; the edits of the user are kept apart, so an answer never overwrites them.
 *
 * Mount the hook anew for another project (`key={projectId}`).
 */
export function useStudioProject(
  client: StudioEngineClient,
  projectId: string,
): UseStudioProjectResult {
  const [savedProject, setSavedProject] = useState<StudioProject | null>(null);
  const [edits, setEdits] = useState<StudioProjectEdits>({});
  const [syncError, setSyncError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [pendingAction, setPendingAction] =
    useState<StudioProjectAction | null>(null);
  const [failure, setFailure] = useState<StudioActionFailure | null>(null);
  // Grows with every read and action: a later read makes the earlier ones outdated, and an action
  // those that started before or during it.
  const versionRef = useRef(0);
  // Whether an action has an open outcome; stays true until the project is known again.
  const needsReconcileRef = useRef(false);

  const readProject = useCallback(
    async (signal: AbortSignal) => {
      const version = ++versionRef.current;
      const isOutdated = () =>
        signal.aborted || version !== versionRef.current;
      try {
        const project = await client.getProject(projectId, { signal });
        if (isOutdated()) return;
        needsReconcileRef.current = false;
        setSavedProject(project);
        setSyncError(null);
      } catch (err) {
        if (!isOutdated()) setSyncError(getErrorMessage(err, SYNC_ERROR));
      }
    },
    [client, projectId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void readProject(controller.signal);
    return () => controller.abort();
  }, [readProject, reloadToken]);

  const isPolling = hasActiveJob(savedProject) && pendingAction === null;
  useEffect(() => {
    if (!isPolling) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await readProject(controller.signal);
      if (!controller.signal.aborted) schedulePoll();
    };
    const schedulePoll = () => {
      timer = setTimeout(() => void poll(), POLL_INTERVAL_MS);
    };
    schedulePoll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [isPolling, readProject]);

  const changedFields = useMemo(
    () => (savedProject ? getChangedFields(savedProject, edits) : {}),
    [savedProject, edits],
  );
  const project = useMemo(
    () => (savedProject ? { ...savedProject, ...edits } : null),
    [savedProject, edits],
  );

  const reload = useCallback(
    () => setReloadToken((current) => current + 1),
    [],
  );

  const edit = useCallback(
    (changes: StudioProjectEdits) =>
      setEdits((current) => ({ ...current, ...changes })),
    [],
  );

  const runAction = async (
    action: StudioProjectAction,
    perform: () => Promise<StudioProject>,
  ) => {
    versionRef.current += 1;
    setPendingAction(action);
    setFailure(null);
    try {
      const nextProject = await perform();
      versionRef.current += 1;
      needsReconcileRef.current = false;
      setSavedProject(nextProject);
      setSyncError(null);
    } catch (err) {
      setFailure({ action, message: getErrorMessage(err, ACTION_ERROR) });
      if (isOutcomeUncertain(err)) needsReconcileRef.current = true;
      // This action may also have outdated the read that an earlier one was waiting for. Only the
      // project is read again; an action may cost money and is never repeated.
      if (needsReconcileRef.current) reload();
    } finally {
      setPendingAction(null);
    }
  };

  return {
    project,
    // A running save may still store a value that the user has already taken back.
    isDirty: pendingAction === "save" || Object.keys(changedFields).length > 0,
    syncError,
    pendingAction,
    failure,
    edit,
    reload,
    save: () =>
      runAction("save", async () => {
        const saved = await client.updateProject(projectId, changedFields);
        setEdits((current) => dropSavedEdits(current, changedFields));
        return saved;
      }),
    startStitch: () =>
      runAction("startStitch", () => client.startStitch(projectId)),
    cancelStitch: () =>
      runAction("cancelStitch", async () => {
        await client.cancelStitch(projectId);
        return client.getProject(projectId);
      }),
    startAnalysis: (request) =>
      runAction("startAnalysis", () =>
        client.startAnalysis(projectId, request),
      ),
    cancelAnalysis: () =>
      runAction("cancelAnalysis", async () => {
        await client.cancelAnalysis(projectId);
        return client.getProject(projectId);
      }),
  };
}

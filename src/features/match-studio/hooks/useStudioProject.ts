import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getErrorMessage } from "../../tournaments/utils/tournamentHelpers";
import type { StudioEngineClient } from "../services/studioEngineClient";
import {
  StudioEngineError,
  type StudioEngineErrorKind,
} from "../services/studioEngineError";
import type {
  StudioAnalysisDraft,
  StudioAnalyzeRequest,
  StudioProject,
} from "../types/studioEngineTypes";
import {
  dropSavedEdits,
  getChangedFields,
  getChangedPlayerFields,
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
  | "cancelAnalysis"
  | "reattribute";

export interface StudioActionFailure {
  action: StudioProjectAction;
  message: string;
}

export interface UseStudioProjectResult {
  /** The saved project with the unsaved edits on top; `null` until it is loaded. */
  project: StudioProject | null;
  /** Whether there are unsaved edits, or an action whose outcome is still open. */
  isDirty: boolean;
  /** Why the last attempt to read the project failed; polling goes on. */
  syncError: string | null;
  pendingAction: StudioProjectAction | null;
  failure: StudioActionFailure | null;
  edit: (changes: StudioProjectEdits) => void;
  reload: () => void;
  /** Saves the edits. Without any, it only reads the project, which settles an open outcome. */
  save: () => Promise<void>;
  startStitch: () => Promise<void>;
  cancelStitch: () => Promise<void>;
  startAnalysis: (request: StudioAnalyzeRequest) => Promise<void>;
  cancelAnalysis: () => Promise<void>;
  /**
   * Saves the changed players and finds the players of all events again.
   *
   * Resolves to the new draft, or to `null` if it failed. A request that may have cost money is
   * never repeated.
   */
  reattribute: (
    rescanUnresolvedCrops: boolean,
  ) => Promise<StudioAnalysisDraft | null>;
}

interface ActionOutcome {
  project: StudioProject;
  /** Whether the engine returned the project; if not, it is only put together from what was sent. */
  isProjectRead: boolean;
}

const hasActiveJob = (project: StudioProject | null): boolean =>
  project !== null &&
  (isJobActive(project.stitchState) || isJobActive(project.analysisState));

/** While these run, the engine may still store a value that the user has already taken back. */
const SAVING_ACTIONS: ReadonlySet<StudioProjectAction | null> = new Set([
  "save",
  "reattribute",
]);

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
  // Whether an action has an open outcome; stays true until the project is known again. The state
  // mirrors the ref for the user interface; a running action still sees the state of an old render.
  const needsReconcileRef = useRef(false);
  const [needsReconcile, setNeedsReconcile] = useState(false);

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
        setNeedsReconcile(false);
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
  const hasChanges = Object.keys(changedFields).length > 0;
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

  /** Runs an action and shows the project that it leaves; resolves to `null` if it failed. */
  const runAction = async <T extends ActionOutcome>(
    action: StudioProjectAction,
    perform: () => Promise<T>,
  ): Promise<T | null> => {
    versionRef.current += 1;
    setPendingAction(action);
    setFailure(null);
    try {
      const outcome = await perform();
      versionRef.current += 1;
      // Without a read, the outcome of an earlier action stays as open as it was.
      if (outcome.isProjectRead) needsReconcileRef.current = false;
      else reload();
      setSavedProject(outcome.project);
      setSyncError(null);
      return outcome;
    } catch (err) {
      setFailure({ action, message: getErrorMessage(err, ACTION_ERROR) });
      if (isOutcomeUncertain(err)) needsReconcileRef.current = true;
      // This action may also have outdated the read that an earlier one was waiting for. Only the
      // project is read again; an action may cost money and is never repeated.
      if (needsReconcileRef.current) reload();
      return null;
    } finally {
      setNeedsReconcile(needsReconcileRef.current);
      setPendingAction(null);
    }
  };

  const runProjectAction = async (
    action: StudioProjectAction,
    perform: () => Promise<StudioProject>,
  ) => {
    await runAction(action, async () => ({
      project: await perform(),
      isProjectRead: true,
    }));
  };

  const reattribute = async (rescanUnresolvedCrops: boolean) => {
    if (!savedProject || pendingAction !== null) return null;
    // The engine keeps every field that is not sent. While an outcome is open, it may hold a value
    // that was taken back since, so all edited fields are sent, not only those known to differ.
    const players = getChangedPlayerFields(
      needsReconcile ? edits : changedFields,
    );
    const outcome = await runAction("reattribute", async () => {
      const draft = await client.reattribute(projectId, {
        ...players,
        rescanUnresolvedCrops,
      });
      // The players are saved by now, whether or not the project can be read again.
      const answer = await client.getProject(projectId).catch(() => null);
      setEdits((current) => dropSavedEdits(current, players));
      return {
        draft,
        isProjectRead: answer !== null,
        project: answer ?? { ...savedProject, ...players },
      };
    });
    return outcome?.draft ?? null;
  };

  return {
    project,
    isDirty: SAVING_ACTIONS.has(pendingAction) || needsReconcile || hasChanges,
    syncError,
    pendingAction,
    failure,
    edit,
    reload,
    save: () =>
      runProjectAction("save", async () => {
        if (!hasChanges) return client.getProject(projectId);
        const saved = await client.updateProject(projectId, changedFields);
        setEdits((current) => dropSavedEdits(current, changedFields));
        return saved;
      }),
    startStitch: () =>
      runProjectAction("startStitch", () => client.startStitch(projectId)),
    cancelStitch: () =>
      runProjectAction("cancelStitch", async () => {
        await client.cancelStitch(projectId);
        return client.getProject(projectId);
      }),
    startAnalysis: (request) =>
      runProjectAction("startAnalysis", () =>
        client.startAnalysis(projectId, request),
      ),
    cancelAnalysis: () =>
      runProjectAction("cancelAnalysis", async () => {
        await client.cancelAnalysis(projectId);
        return client.getProject(projectId);
      }),
    reattribute,
  };
}

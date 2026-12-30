import { useCallback, useState } from "react";
import { getErrorMessage } from "../../tournaments/utils/tournamentHelpers";
import type { StudioEngineClient } from "../services/studioEngineClient";
import type { StudioProjectSummary } from "../types/studioEngineTypes";
import { clearReentryBox } from "../utils/loupePresetStorage";
import { removeReviewOfDeletedProject } from "../utils/reviewStorage";
import { useAsyncResource, type AsyncResource } from "./useAsyncResource";

const LIST_ERROR = "Failed to load the studio projects.";
const DELETE_ERROR = "Failed to delete the project.";

export interface UseStudioProjectsResult {
  projects: AsyncResource<StudioProjectSummary[]>;
  /** Projects that are being deleted right now. */
  deletingIds: ReadonlySet<string>;
  deleteError: string | null;
  deleteProject: (projectId: string) => Promise<void>;
}

const withoutId = (
  ids: ReadonlySet<string>,
  removedId: string,
): ReadonlySet<string> => new Set([...ids].filter((id) => id !== removedId));

/** Lists the projects saved by the local engine and deletes them. */
export function useStudioProjects(
  client: StudioEngineClient,
): UseStudioProjectsResult {
  const loadProjects = useCallback(
    (signal: AbortSignal) => client.listProjects({ signal }),
    [client],
  );
  const projects = useAsyncResource(loadProjects, LIST_ERROR);
  const [deletingIds, setDeletingIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const deleteProject = async (projectId: string) => {
    setDeletingIds((current) => new Set([...current, projectId]));
    setDeleteError(null);
    try {
      await client.deleteProject(projectId);
      removeReviewOfDeletedProject(projectId);
      clearReentryBox(projectId);
    } catch (err) {
      setDeleteError(getErrorMessage(err, DELETE_ERROR));
    } finally {
      setDeletingIds((current) => withoutId(current, projectId));
      // The list also shows why a deletion failed, e.g. a job that is still running.
      projects.reload();
    }
  };

  return { projects, deletingIds, deleteError, deleteProject };
}

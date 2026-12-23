import { useCallback, useState } from "react";
import { getErrorMessage } from "../../tournaments/utils/tournamentHelpers";
import type { StudioEngineClient } from "../services/studioEngineClient";
import type { StudioProjectSummary } from "../types/studioEngineTypes";
import { useAsyncResource, type AsyncResource } from "./useAsyncResource";

const LIST_ERROR = "Failed to load the studio projects.";
const DELETE_ERROR = "Failed to delete the project.";

export interface UseStudioProjectsResult {
  projects: AsyncResource<StudioProjectSummary[]>;
  /** Project that is being deleted right now. */
  deletingId: string | null;
  deleteError: string | null;
  deleteProject: (projectId: string) => Promise<void>;
}

/** Lists the projects saved by the local engine and deletes them. */
export function useStudioProjects(
  client: StudioEngineClient,
): UseStudioProjectsResult {
  const loadProjects = useCallback(
    (signal: AbortSignal) => client.listProjects({ signal }),
    [client],
  );
  const projects = useAsyncResource(loadProjects, LIST_ERROR);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const deleteProject = async (projectId: string) => {
    setDeletingId(projectId);
    setDeleteError(null);
    try {
      await client.deleteProject(projectId);
    } catch (err) {
      setDeleteError(getErrorMessage(err, DELETE_ERROR));
    } finally {
      setDeletingId(null);
      // The list also shows why a deletion failed, e.g. a job that is still running.
      projects.reload();
    }
  };

  return { projects, deletingId, deleteError, deleteProject };
}

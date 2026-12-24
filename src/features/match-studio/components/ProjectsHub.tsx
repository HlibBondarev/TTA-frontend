import React, { useState } from "react";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "../../tournaments/components/TournamentStatus";
import {
  formatMatchNumber,
  formatMatchSchedule,
} from "../../tournaments/utils/tournamentHelpers";
import { useStudioConfirm } from "../hooks/studioConfirmContext";
import { useStudioProjects } from "../hooks/useStudioProjects";
import type { StudioEngineClient } from "../services/studioEngineClient";
import type { StudioProjectSummary } from "../types/studioEngineTypes";
import { formatProjectMode } from "../utils/projectModeUtils";
import { formatDuration } from "../utils/studioFormatUtils";
import { JobStatusBadge } from "./JobStatusBadge";
import { NewProjectCreator } from "./NewProjectCreator";
import {
  HeaderCell,
  StudioBadge,
  StudioButton,
  StudioNotice,
  StudioPanel,
} from "./StudioControls";

const COLUMNS = [
  "Match",
  "Tournament",
  "Scheduled",
  "Mode",
  "Clips",
  "Protocol",
  "Stitch",
  "Analysis",
  "Actions",
];

interface ProjectRowProps {
  project: StudioProjectSummary;
  isDeleting: boolean;
  onOpen: () => void;
  onDelete: () => void;
}

const getMatchTitle = (project: StudioProjectSummary): string =>
  `${project.homeTeamName} vs ${project.guestTeamName}`;

const ProjectRow: React.FC<ProjectRowProps> = ({
  project,
  isDeleting,
  onOpen,
  onDelete,
}) => {
  const matchTitle = getMatchTitle(project);
  return (
    <tr className="border-t border-gray-800 text-xs text-gray-200">
      <th scope="row" className="px-2 py-2 text-left font-bold">
        {matchTitle}
        <span className="block text-[11px] font-normal text-gray-500">
          {formatMatchNumber(project.matchNumber)}
        </span>
      </th>
      <td className="px-2 py-2">{project.tournamentName}</td>
      <td className="whitespace-nowrap px-2 py-2">
        {formatMatchSchedule(project.scheduledAt)}
      </td>
      <td className="px-2 py-2">
        <StudioBadge>{formatProjectMode(project)}</StudioBadge>
      </td>
      <td className="px-2 py-2">{project.clipCount}</td>
      <td className="px-2 py-2">
        <StudioBadge tone={project.hasProtocol ? "success" : "neutral"}>
          {project.hasProtocol ? "Protocol" : "No protocol"}
        </StudioBadge>
      </td>
      <td className="space-x-1 px-2 py-2">
        <JobStatusBadge
          status={project.stitchStatus}
          progressPercent={project.stitchProgressPercent}
        />
        {project.totalDurationSec !== null && (
          <span>{formatDuration(project.totalDurationSec)}</span>
        )}
        {project.isStale && <StudioBadge tone="warning">Stale</StudioBadge>}
      </td>
      <td className="space-x-1 px-2 py-2">
        <JobStatusBadge
          status={project.analysisStatus}
          progressPercent={project.analysisProgressPercent}
        />
        {project.hasDraft && <StudioBadge tone="success">Draft</StudioBadge>}
      </td>
      <td className="px-2 py-2">
        <div className="flex gap-2">
          <StudioButton
            variant="primary"
            disabled={isDeleting}
            aria-label={`Open ${matchTitle}`}
            onClick={onOpen}
          >
            Open
          </StudioButton>
          <StudioButton
            variant="danger"
            disabled={isDeleting}
            aria-label={`Delete ${matchTitle}`}
            onClick={onDelete}
          >
            {isDeleting ? "Deleting…" : "Delete"}
          </StudioButton>
        </div>
      </td>
    </tr>
  );
};

interface ProjectsTableProps {
  projects: readonly StudioProjectSummary[];
  deletingIds: ReadonlySet<string>;
  onOpen: (projectId: string) => void;
  onDelete: (project: StudioProjectSummary) => void;
}

const ProjectsTable: React.FC<ProjectsTableProps> = ({
  projects,
  deletingIds,
  onOpen,
  onDelete,
}) => (
  <div className="overflow-x-auto">
    <table className="w-full border-collapse">
      <caption className="sr-only">Saved studio projects</caption>
      <thead>
        <tr>
          {COLUMNS.map((column) => (
            <HeaderCell key={column}>{column}</HeaderCell>
          ))}
        </tr>
      </thead>
      <tbody>
        {projects.map((project) => (
          <ProjectRow
            key={project.projectId}
            project={project}
            isDeleting={deletingIds.has(project.projectId)}
            onOpen={() => onOpen(project.projectId)}
            onDelete={() => onDelete(project)}
          />
        ))}
      </tbody>
    </table>
  </div>
);

export interface ProjectsHubProps {
  client: StudioEngineClient;
  onOpenProject: (projectId: string) => void;
}

/** Start page of Match Studio: the projects saved on this computer and the creator of new ones. */
export const ProjectsHub: React.FC<ProjectsHubProps> = ({
  client,
  onOpenProject,
}) => {
  const confirm = useStudioConfirm();
  const { projects, deletingIds, deleteError, deleteProject } =
    useStudioProjects(client);
  const [isCreatorOpen, setIsCreatorOpen] = useState(false);

  const requestDelete = (project: StudioProjectSummary) =>
    confirm({
      title: "Delete Project",
      message:
        `Delete the project "${getMatchTitle(project)}" with its review video, protocol and ` +
        "analysis draft? The original clips stay on the disk.",
      confirmLabel: "Delete Project",
      onConfirm: () => void deleteProject(project.projectId),
    });

  return (
    <div className="space-y-4">
      {isCreatorOpen && (
        <NewProjectCreator
          client={client}
          onCreated={onOpenProject}
          onCancel={() => setIsCreatorOpen(false)}
        />
      )}
      <StudioPanel
        title="Projects"
        description="Saved by the local engine on this computer."
        actions={
          <>
            <StudioButton
              disabled={projects.isLoading}
              onClick={projects.reload}
            >
              Refresh
            </StudioButton>
            <StudioButton
              variant="primary"
              disabled={isCreatorOpen}
              onClick={() => setIsCreatorOpen(true)}
            >
              New Project
            </StudioButton>
          </>
        }
      >
        {deleteError && <StudioNotice tone="error">{deleteError}</StudioNotice>}
        {projects.errorMessage && (
          <ErrorState
            message={projects.errorMessage}
            onRetry={projects.reload}
          />
        )}
        {projects.isLoading && !projects.data && (
          <LoadingState message="Loading projects..." />
        )}
        {projects.data?.length === 0 && (
          <EmptyState message="No projects yet. Create one from a tournament match." />
        )}
        {projects.data && projects.data.length > 0 && (
          <ProjectsTable
            projects={projects.data}
            deletingIds={deletingIds}
            onOpen={onOpenProject}
            onDelete={requestDelete}
          />
        )}
      </StudioPanel>
    </div>
  );
};

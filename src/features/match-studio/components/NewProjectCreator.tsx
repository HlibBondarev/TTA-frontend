import React from "react";
import { ErrorState } from "../../tournaments/components/TournamentStatus";
import {
  ALL_SPORTS_FILTER,
  formatMatchNumber,
  formatMatchSchedule,
  getTeamLabel,
  GUEST_TEAM_FALLBACK,
  HOME_TEAM_FALLBACK,
} from "../../tournaments/utils/tournamentHelpers";
import type { MatchWithDetailsResponse } from "../../../services/tournamentService";
import type { AsyncResource } from "../hooks/useAsyncResource";
import { useProjectCreator } from "../hooks/useProjectCreator";
import type { StudioEngineClient } from "../services/studioEngineClient";
import type { MatchStudioSnapshotResponse } from "../types/studioEngineTypes";
import { SIDE_LABELS, TEAM_SIDES } from "../utils/lineupUtils";
import {
  formatProjectMode,
  getSidesWithLineup,
  type ProjectModeChoice,
} from "../utils/projectModeUtils";
import {
  StudioButton,
  StudioNotice,
  StudioPanel,
  StudioSelect,
} from "./StudioControls";

interface NamedItem {
  id?: string;
  name?: string | null;
}

const toOptions = (items: readonly NamedItem[] | null) =>
  (items ?? []).map(({ id = "", name }) => ({
    value: id,
    label: name?.trim() || "Unnamed",
  }));

const formatMatchOption = (match: MatchWithDetailsResponse): string =>
  [
    formatMatchNumber(match.matchNumber),
    `${getTeamLabel(match.homeTeamName, HOME_TEAM_FALLBACK)} vs ${getTeamLabel(match.guestTeamName, GUEST_TEAM_FALLBACK)}`,
    formatMatchSchedule(match.scheduledAt),
  ].join(" · ");

const getPlaceholder = (
  resource: AsyncResource<unknown[]>,
  prompt: string,
  emptyLabel: string,
): string => {
  if (resource.isLoading) return "Loading…";
  return resource.data?.length === 0 ? emptyLabel : prompt;
};

const ResourceError: React.FC<{ resource: AsyncResource<unknown> }> = ({
  resource,
}) =>
  resource.errorMessage ? (
    <ErrorState message={resource.errorMessage} onRetry={resource.reload} />
  ) : null;

interface ModeSelectorProps {
  snapshot: MatchStudioSnapshotResponse;
  choice: ProjectModeChoice | null;
  onSelect: (choice: ProjectModeChoice) => void;
}

const MODE_CHOICES: readonly ProjectModeChoice[] = [
  { mode: "dual_team", singleTeamSide: null },
  ...TEAM_SIDES.map((side) => ({
    mode: "single_team" as const,
    singleTeamSide: side,
  })),
];

/** Offers the team modes that the lineups of the match allow. */
const ModeSelector: React.FC<ModeSelectorProps> = ({
  snapshot,
  choice,
  onSelect,
}) => {
  const sides = getSidesWithLineup(snapshot);
  if (!choice) {
    return (
      <StudioNotice tone="error">
        Neither team has a lineup for this match, so a project cannot be created.
        Submit at least one lineup first.
      </StudioNotice>
    );
  }
  if (sides.length === 1) {
    const [side] = sides;
    const teamName = getTeamLabel(snapshot.teams?.[side]?.name, SIDE_LABELS[side]);
    return (
      <StudioNotice tone="warning">
        {`Only ${teamName} has a lineup, so the project uses the ${formatProjectMode(choice)} mode.`}
      </StudioNotice>
    );
  }
  return (
    <fieldset className="space-y-2">
      <legend className="text-[11px] font-semibold text-gray-400">
        Team mode
      </legend>
      <div className="flex flex-wrap gap-4">
        {MODE_CHOICES.map((option) => {
          const label = formatProjectMode(option);
          return (
            <label
              key={label}
              className="flex items-center gap-2 text-xs text-gray-200"
            >
              <input
                type="radio"
                name="studio-project-mode"
                checked={formatProjectMode(choice) === label}
                onChange={() => onSelect(option)}
              />
              {label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
};

export interface NewProjectCreatorProps {
  client: StudioEngineClient;
  onCreated: (projectId: string) => void;
  onCancel: () => void;
}

/** Creates a project: optional sport filter, tournament, match and team mode. */
export const NewProjectCreator: React.FC<NewProjectCreatorProps> = ({
  client,
  onCreated,
  onCancel,
}) => {
  const creator = useProjectCreator(client, onCreated);
  const { selection, sports, tournaments, matches, snapshot } = creator;

  return (
    <StudioPanel
      title="New Project"
      description="Choose a match; its lineups and settings are copied into the project."
      actions={<StudioButton onClick={onCancel}>Close</StudioButton>}
    >
      <div className="grid grid-cols-3 gap-3">
        <StudioSelect
          label="Sport (optional)"
          value={selection.sportId}
          options={[
            { value: ALL_SPORTS_FILTER, label: "All sports" },
            ...toOptions(sports.data),
          ]}
          onChange={creator.selectSport}
        />
        <StudioSelect
          label="Tournament"
          value={selection.tournamentId}
          options={[
            {
              value: "",
              label: getPlaceholder(
                tournaments,
                "Select a tournament",
                "No tournaments found",
              ),
            },
            ...toOptions(tournaments.data),
          ]}
          onChange={creator.selectTournament}
        />
        <StudioSelect
          label="Match"
          value={selection.matchId}
          disabled={!selection.tournamentId}
          options={[
            {
              value: "",
              label: getPlaceholder(
                matches,
                "Select a match",
                "No matches found",
              ),
            },
            ...(matches.data ?? []).map((match) => ({
              value: match.id ?? "",
              label: formatMatchOption(match),
            })),
          ]}
          onChange={creator.selectMatch}
        />
      </div>

      <ResourceError resource={sports} />
      <ResourceError resource={tournaments} />
      <ResourceError resource={matches} />
      <ResourceError resource={snapshot} />
      {snapshot.isLoading && (
        <StudioNotice tone="info">Loading the match snapshot…</StudioNotice>
      )}
      {snapshot.data && (
        <ModeSelector
          snapshot={snapshot.data}
          choice={creator.modeChoice}
          onSelect={creator.selectMode}
        />
      )}
      {creator.createError && (
        <StudioNotice tone="error">{creator.createError}</StudioNotice>
      )}

      <StudioButton
        variant="primary"
        disabled={!creator.modeChoice || creator.isCreating}
        onClick={() => void creator.createProject()}
      >
        {creator.isCreating ? "Creating…" : "Create Project"}
      </StudioButton>
    </StudioPanel>
  );
};

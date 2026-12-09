import React, { useId } from "react";
import type {
  RosterPlayerResponse,
  TeamResponse,
} from "../../../services/tournamentService";
import type {
  LazyResourceEntries,
  LazyResourceEntry,
} from "../hooks/useLazyResource";
import { PlayerList } from "./PlayerList";
import { EmptyState, ErrorState, LoadingState } from "./TournamentStatus";

export interface TournamentTeamsListProps {
  teams: readonly TeamResponse[];
  rosters: LazyResourceEntries<RosterPlayerResponse[]>;
  expandedTeamId: string | null;
  onToggleTeam: (teamId: string) => void;
  onRetryRoster: (teamId: string) => void;
}

interface TeamRosterPanelProps {
  teamId: string;
  teamName: string;
  entry?: LazyResourceEntry<RosterPlayerResponse[]>;
  onRetry: (teamId: string) => void;
}

const TeamRosterPanel: React.FC<TeamRosterPanelProps> = ({
  teamId,
  teamName,
  entry,
  onRetry,
}) => {
  if (entry?.status === "error") {
    return (
      <ErrorState
        message={entry.error ?? "Failed to load team roster."}
        onRetry={() => onRetry(teamId)}
      />
    );
  }
  if (entry?.status !== "success" || !entry.data) {
    return <LoadingState message="Loading roster..." />;
  }

  return (
    <PlayerList
      label={`${teamName} roster`}
      players={entry.data}
      emptyMessage="No players in this roster yet."
    />
  );
};

interface TeamItemProps {
  team: TeamResponse;
  isExpanded: boolean;
  entry?: LazyResourceEntry<RosterPlayerResponse[]>;
  onToggle: (teamId: string) => void;
  onRetry: (teamId: string) => void;
}

const TeamItem: React.FC<TeamItemProps> = ({
  team,
  isExpanded,
  entry,
  onToggle,
  onRetry,
}) => {
  const panelId = useId();
  const teamId = team.id ?? "";
  const teamName = team.name?.trim() || "Unnamed Team";

  return (
    <li className="bg-gray-900 border border-gray-800 rounded-xl overflow-hidden">
      <button
        type="button"
        aria-expanded={isExpanded}
        aria-controls={panelId}
        disabled={!teamId}
        onClick={() => onToggle(teamId)}
        className="w-full p-3 flex items-center justify-between text-left text-xs font-semibold text-white hover:bg-gray-800 transition-colors cursor-pointer"
      >
        <span>{teamName}</span>
        <span aria-hidden="true" className="text-gray-500">
          {isExpanded ? "▲" : "▼"}
        </span>
      </button>
      {isExpanded && (
        <div id={panelId} className="p-3 pt-0">
          <TeamRosterPanel
            teamId={teamId}
            teamName={teamName}
            entry={entry}
            onRetry={onRetry}
          />
        </div>
      )}
    </li>
  );
};

/**
 * Read-only list of tournament teams; expanding a team reveals its roster sorted by cap number.
 */
export const TournamentTeamsList: React.FC<TournamentTeamsListProps> = ({
  teams,
  rosters,
  expandedTeamId,
  onToggleTeam,
  onRetryRoster,
}) => {
  if (teams.length === 0) {
    return <EmptyState message="No teams registered for this tournament." />;
  }

  return (
    <ul aria-label="Tournament teams" className="space-y-2">
      {teams.map((team, index) => (
        <TeamItem
          key={team.id ?? `team-${String(index)}`}
          team={team}
          isExpanded={!!team.id && expandedTeamId === team.id}
          entry={team.id ? rosters[team.id] : undefined}
          onToggle={onToggleTeam}
          onRetry={onRetryRoster}
        />
      ))}
    </ul>
  );
};

import React, { useCallback, useId, useRef, useState } from "react";
import type {
  MatchWithDetailsResponse,
  TournamentResponse,
} from "../../../services/tournamentService";
import { useTournamentDetails } from "../hooks/useTournamentDetails";
import {
  useTournamentMatchTracking,
  type StartTournamentMatchHandler,
} from "../hooks/useTournamentMatchTracking";
import { formatTournamentDateRange } from "../utils/tournamentHelpers";
import { UNFINISHED_MATCH_NOTICE } from "../utils/trackingHelpers";
import {
  TournamentMatchCard,
  type TrackTeamHandler,
} from "./TournamentMatchCard";
import { TournamentTeamsList } from "./TournamentTeamsList";
import {
  AdminBadge,
  EmptyState,
  ErrorState,
  LoadingState,
  OrganizerBadge,
  UnfinishedMatchNotice,
} from "./TournamentStatus";

export type TournamentDetailTab = "MATCHES" | "TEAMS";

const TABS: ReadonlyArray<{ id: TournamentDetailTab; label: string }> = [
  { id: "MATCHES", label: "Matches" },
  { id: "TEAMS", label: "Teams & Rosters" },
];

export interface TournamentDetailViewProps {
  tournament: TournamentResponse;
  sportName: string;
  isOrganizer: boolean;
  isGlobalAdmin: boolean;
  /** Whether the user may launch TTA tracking: the tournament organizer or a global admin. */
  canTrack: boolean;
  hasUnfinishedMatch: boolean;
  currentUserId?: string;
  onBack: () => void;
  onStartTournamentMatch: StartTournamentMatchHandler;
}

const toggleValue = (current: string | null, next: string): string | null =>
  current === next ? null : next;

interface TournamentRoleBadgeProps {
  isOrganizer: boolean;
  isGlobalAdmin: boolean;
}

/**
 * Shows the Organizer badge for the tournament owner, otherwise the Admin badge for a global admin.
 */
const TournamentRoleBadge: React.FC<TournamentRoleBadgeProps> = ({
  isOrganizer,
  isGlobalAdmin,
}) => {
  if (isOrganizer) return <OrganizerBadge />;
  if (isGlobalAdmin) return <AdminBadge />;
  return null;
};

interface TabListProps {
  activeTab: TournamentDetailTab;
  idPrefix: string;
  onSelect: (tab: TournamentDetailTab) => void;
}

type TabIndexResolver = (currentIndex: number, tabCount: number) => number;

/**
 * Keyboard bindings of the ARIA tabs pattern. Enter and Space are intentionally absent:
 * native button activation already handles them.
 */
const TAB_KEY_RESOLVERS = new Map<string, TabIndexResolver>([
  ["ArrowRight", (index, count) => (index + 1) % count],
  ["ArrowLeft", (index, count) => (index - 1 + count) % count],
  ["Home", () => 0],
  ["End", (_index, count) => count - 1],
]);

const TabList: React.FC<TabListProps> = ({ activeTab, idPrefix, onSelect }) => {
  const tabRefs = useRef<
    Partial<Record<TournamentDetailTab, HTMLButtonElement | null>>
  >({});

  const handleKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentIndex: number,
  ) => {
    const resolveIndex = TAB_KEY_RESOLVERS.get(event.key);
    if (!resolveIndex) return;

    event.preventDefault();
    const nextTab = TABS[resolveIndex(currentIndex, TABS.length)];
    tabRefs.current[nextTab.id]?.focus();
    onSelect(nextTab.id);
  };

  return (
    <div
      role="tablist"
      aria-label="Tournament sections"
      className="grid grid-cols-2 gap-1 p-1 bg-gray-900 border border-gray-800 rounded-xl"
    >
      {TABS.map((tab, index) => {
        const isActive = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            ref={(node) => {
              tabRefs.current[tab.id] = node;
            }}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${tab.id}`}
            tabIndex={isActive ? 0 : -1}
            aria-selected={isActive}
            aria-controls={isActive ? `${idPrefix}-panel-${tab.id}` : undefined}
            onClick={() => onSelect(tab.id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={`py-2 text-[11px] font-bold uppercase rounded-lg transition-colors cursor-pointer ${
              isActive
                ? "bg-purple-700 text-white"
                : "text-gray-400 hover:text-gray-200"
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
};

/**
 * Read-only tournament detail view with Matches and Teams & Rosters tabs.
 * Tracking actions are rendered only for users allowed to track (`canTrack`).
 */
export const TournamentDetailView: React.FC<TournamentDetailViewProps> = ({
  tournament,
  sportName,
  isOrganizer,
  isGlobalAdmin,
  canTrack,
  hasUnfinishedMatch,
  currentUserId,
  onBack,
  onStartTournamentMatch,
}) => {
  const idPrefix = useId();
  const [activeTab, setActiveTab] = useState<TournamentDetailTab>("MATCHES");
  const [expandedMatchId, setExpandedMatchId] = useState<string | null>(null);
  const [expandedTeamId, setExpandedTeamId] = useState<string | null>(null);

  const details = useTournamentDetails(tournament.id ?? "");
  const tracking = useTournamentMatchTracking({
    tournament,
    currentUserId,
    canTrack,
    hasUnfinishedMatch,
    onStartTournamentMatch,
  });

  const { loadLineups, loadRoster } = details;
  const { handleStartTracking } = tracking;

  const handleToggleMatch = useCallback(
    (match: MatchWithDetailsResponse) => {
      if (!match.id) return;
      setExpandedMatchId((current) => toggleValue(current, match.id ?? ""));
      loadLineups(match.id);
    },
    [loadLineups],
  );

  const handleRetryLineups = useCallback(
    (match: MatchWithDetailsResponse) => {
      if (match.id) loadLineups(match.id);
    },
    [loadLineups],
  );

  const handleToggleTeam = useCallback(
    (teamId: string) => {
      setExpandedTeamId((current) => toggleValue(current, teamId));
      loadRoster(teamId);
    },
    [loadRoster],
  );

  const handleTrack = useCallback<TrackTeamHandler>(
    (match, teamId, lineupSize) => {
      void handleStartTracking(match, teamId, lineupSize);
    },
    [handleStartTracking],
  );

  const renderTabContent = () => {
    if (details.isLoading) {
      return <LoadingState message="Loading tournament details..." />;
    }
    if (details.errorMessage) {
      return (
        <ErrorState message={details.errorMessage} onRetry={details.retry} />
      );
    }
    if (activeTab === "TEAMS") {
      return (
        <TournamentTeamsList
          teams={details.teams}
          rosters={details.rosters}
          expandedTeamId={expandedTeamId}
          onToggleTeam={handleToggleTeam}
          onRetryRoster={loadRoster}
        />
      );
    }
    if (details.matches.length === 0) {
      return <EmptyState message="No matches scheduled for this tournament." />;
    }
    return (
      <ul aria-label="Tournament matches" className="space-y-2">
        {details.matches.map((match, index) => (
          <TournamentMatchCard
            key={match.id ?? `match-${String(index)}`}
            match={match}
            isExpanded={!!match.id && expandedMatchId === match.id}
            lineupEntry={match.id ? details.lineups[match.id] : undefined}
            canTrack={canTrack}
            hasUnfinishedMatch={hasUnfinishedMatch}
            submitting={tracking.submitting}
            onToggle={handleToggleMatch}
            onRetryLineups={handleRetryLineups}
            onTrack={handleTrack}
          />
        ))}
      </ul>
    );
  };

  return (
    <div className="w-full max-w-md mx-auto flex flex-col flex-1 p-4 bg-gray-950 text-gray-100 overflow-y-auto">
      <header className="pb-3 border-b border-gray-800 mb-4 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-black uppercase text-purple-400 tracking-wider">
            {tournament.name?.trim() || "Untitled Tournament"}
          </h2>
          <button
            type="button"
            onClick={onBack}
            disabled={tracking.submitting !== null}
            className="shrink-0 text-xs bg-gray-900 hover:bg-gray-800 disabled:opacity-50 text-gray-300 px-3 py-1 rounded border border-gray-700 transition-colors cursor-pointer"
          >
            Back to Tournaments
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-gray-400">
          <span className="text-purple-300">{sportName}</span>
          <span>{formatTournamentDateRange(tournament)}</span>
          <TournamentRoleBadge
            isOrganizer={isOrganizer}
            isGlobalAdmin={isGlobalAdmin}
          />
        </div>
      </header>

      <div className="space-y-4">
        {canTrack && hasUnfinishedMatch && (
          <UnfinishedMatchNotice message={UNFINISHED_MATCH_NOTICE} />
        )}

        {tracking.trackingError && (
          <div
            role="alert"
            className="p-3 flex items-start justify-between gap-2 text-xs bg-red-950/50 border border-red-800 text-red-200 rounded-xl"
          >
            <span>{tracking.trackingError}</span>
            <button
              type="button"
              onClick={tracking.dismissTrackingError}
              className="shrink-0 text-[10px] uppercase font-bold text-red-100 hover:text-white cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        <TabList
          activeTab={activeTab}
          idPrefix={idPrefix}
          onSelect={setActiveTab}
        />

        <div
          role="tabpanel"
          id={`${idPrefix}-panel-${activeTab}`}
          aria-labelledby={`${idPrefix}-tab-${activeTab}`}
        >
          {renderTabContent()}
        </div>
      </div>
    </div>
  );
};

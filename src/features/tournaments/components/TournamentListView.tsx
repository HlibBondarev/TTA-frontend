import React, { useId } from "react";
import type { SportLookup } from "../../../db/ttaDatabase";
import type { TournamentResponse } from "../../../services/tournamentService";
import {
  ALL_SPORTS_FILTER,
  canTrackAnyTournament,
  formatTournamentDateRange,
  isTournamentOrganizer,
  resolveSportName,
} from "../utils/tournamentHelpers";
import { UNFINISHED_MATCH_NOTICE } from "../utils/trackingHelpers";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  OrganizerBadge,
  UnfinishedMatchNotice,
} from "./TournamentStatus";

export interface TournamentListViewProps {
  sports: readonly SportLookup[];
  sportsError: string | null;
  selectedSportId: string;
  tournaments: readonly TournamentResponse[];
  isLoading: boolean;
  errorMessage: string | null;
  hasUnfinishedMatch: boolean;
  isGlobalAdmin: boolean;
  userSub?: string;
  onSelectSport: (sportId: string) => void;
  onRetry: () => void;
  onRetrySports: () => void;
  onSelectTournament: (tournament: TournamentResponse) => void;
  onBackToMenu: () => void;
}

interface TournamentCardProps {
  tournament: TournamentResponse;
  sportName: string;
  isOrganizer: boolean;
  onSelect: (tournament: TournamentResponse) => void;
}

const TournamentCard: React.FC<TournamentCardProps> = ({
  tournament,
  sportName,
  isOrganizer,
  onSelect,
}) => (
  <li>
    <button
      type="button"
      onClick={() => onSelect(tournament)}
      className="w-full p-3 bg-gray-900 hover:bg-gray-800 border border-gray-800 hover:border-purple-700/60 rounded-xl text-left transition-colors cursor-pointer"
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-sm font-bold text-white">
          {tournament.name?.trim() || "Untitled Tournament"}
        </span>
        {isOrganizer && <OrganizerBadge />}
      </div>
      <div className="mt-1 text-[11px] text-purple-300">{sportName}</div>
      <div className="text-[11px] text-gray-400">
        {formatTournamentDateRange(tournament)}
      </div>
    </button>
  </li>
);

type TournamentListContentProps = Pick<
  TournamentListViewProps,
  | "sports"
  | "tournaments"
  | "isLoading"
  | "errorMessage"
  | "userSub"
  | "onRetry"
  | "onSelectTournament"
>;

const TournamentListContent: React.FC<TournamentListContentProps> = ({
  sports,
  tournaments,
  isLoading,
  errorMessage,
  userSub,
  onRetry,
  onSelectTournament,
}) => {
  if (isLoading) return <LoadingState message="Loading tournaments..." />;
  if (errorMessage) {
    return <ErrorState message={errorMessage} onRetry={onRetry} />;
  }
  if (tournaments.length === 0) {
    return <EmptyState message="No tournaments found." />;
  }

  return (
    <ul aria-label="Tournaments list" className="space-y-2">
      {tournaments.map((tournament, index) => (
        <TournamentCard
          key={tournament.id ?? `tournament-${String(index)}`}
          tournament={tournament}
          sportName={resolveSportName(sports, tournament.sportId)}
          isOrganizer={isTournamentOrganizer(tournament, userSub)}
          onSelect={onSelectTournament}
        />
      ))}
    </ul>
  );
};

/**
 * Browsable list of tournaments with a sport discipline filter.
 */
export const TournamentListView: React.FC<TournamentListViewProps> = ({
  sports,
  sportsError,
  selectedSportId,
  tournaments,
  isLoading,
  errorMessage,
  hasUnfinishedMatch,
  isGlobalAdmin,
  userSub,
  onSelectSport,
  onRetry,
  onRetrySports,
  onSelectTournament,
  onBackToMenu,
}) => {
  const sportFilterId = useId();
  // Read-only viewers cannot track tournament matches, so the tracking notice is irrelevant to them.
  const showUnfinishedMatchNotice =
    hasUnfinishedMatch &&
    canTrackAnyTournament(tournaments, userSub, isGlobalAdmin);

  return (
    <div className="w-full max-w-md mx-auto flex flex-col flex-1 p-4 bg-gray-950 text-gray-100 overflow-y-auto">
      <header className="flex items-center justify-between pb-3 border-b border-gray-800 mb-4">
        <h2 className="text-sm font-black uppercase text-purple-400 tracking-wider">
          Tournaments
        </h2>
        <button
          type="button"
          onClick={onBackToMenu}
          className="text-xs bg-gray-900 hover:bg-gray-800 text-gray-300 px-3 py-1 rounded border border-gray-700 transition-colors cursor-pointer"
        >
          Back to Menu
        </button>
      </header>

      <div className="space-y-4">
        {showUnfinishedMatchNotice && (
          <UnfinishedMatchNotice message={UNFINISHED_MATCH_NOTICE} />
        )}

        <div className="flex flex-col gap-1 text-[10px] uppercase font-bold text-gray-400">
          <label htmlFor={sportFilterId}>Sport discipline</label>
          <select
            id={sportFilterId}
            value={selectedSportId}
            onChange={(event) => onSelectSport(event.target.value)}
            className="px-3 py-2 bg-gray-900 border border-gray-700 rounded-lg text-xs text-gray-100 normal-case font-medium"
          >
            <option value={ALL_SPORTS_FILTER}>All Sports</option>
            {sports.map((sport) => (
              <option key={sport.id} value={sport.id}>
                {sport.name}
              </option>
            ))}
          </select>
        </div>

        {sportsError && (
          <ErrorState message={sportsError} onRetry={onRetrySports} />
        )}

        <TournamentListContent
          sports={sports}
          tournaments={tournaments}
          isLoading={isLoading}
          errorMessage={errorMessage}
          userSub={userSub}
          onRetry={onRetry}
          onSelectTournament={onSelectTournament}
        />
      </div>
    </div>
  );
};

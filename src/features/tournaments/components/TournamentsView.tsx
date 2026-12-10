import React, { useCallback, useState } from "react";
import { useDispatch } from "react-redux";
import { navigateToHub } from "../../../store/slices/navigationSlice";
import type { TournamentResponse } from "../../../services/tournamentService";
import { useTournaments } from "../hooks/useTournaments";
import type { StartTournamentMatchHandler } from "../hooks/useTournamentMatchTracking";
import {
  canTrackTournamentMatches,
  isTournamentOrganizer,
  resolveSportName,
} from "../utils/tournamentHelpers";
import { TournamentDetailView } from "./TournamentDetailView";
import { TournamentListView } from "./TournamentListView";

export interface TournamentsViewProps {
  onStartTournamentMatch: StartTournamentMatchHandler;
}

/**
 * Top-level Tournaments feature container switching between the list and detail views.
 */
export const TournamentsView: React.FC<TournamentsViewProps> = ({
  onStartTournamentMatch,
}) => {
  const dispatch = useDispatch();
  const tournamentsState = useTournaments();
  const [selectedTournament, setSelectedTournament] =
    useState<TournamentResponse | null>(null);

  const handleBackToMenu = useCallback(() => {
    dispatch(navigateToHub());
  }, [dispatch]);

  const handleBackToList = useCallback(() => {
    setSelectedTournament(null);
  }, []);

  if (selectedTournament) {
    const isOrganizer = isTournamentOrganizer(
      selectedTournament,
      tournamentsState.userSub,
    );
    const canTrack = canTrackTournamentMatches(
      selectedTournament,
      tournamentsState.userSub,
      tournamentsState.isGlobalAdmin,
    );

    return (
      <TournamentDetailView
        key={selectedTournament.id}
        tournament={selectedTournament}
        sportName={resolveSportName(
          tournamentsState.sports,
          selectedTournament.sportId,
        )}
        isOrganizer={isOrganizer}
        isGlobalAdmin={tournamentsState.isGlobalAdmin}
        canTrack={canTrack}
        hasUnfinishedMatch={tournamentsState.hasUnfinishedMatch}
        currentUserId={tournamentsState.currentUserId}
        onBack={handleBackToList}
        onStartTournamentMatch={onStartTournamentMatch}
      />
    );
  }

  return (
    <TournamentListView
      sports={tournamentsState.sports}
      sportsError={tournamentsState.sportsError}
      selectedSportId={tournamentsState.selectedSportId}
      tournaments={tournamentsState.tournaments}
      isLoading={tournamentsState.isLoading}
      errorMessage={tournamentsState.errorMessage}
      hasUnfinishedMatch={tournamentsState.hasUnfinishedMatch}
      isGlobalAdmin={tournamentsState.isGlobalAdmin}
      userSub={tournamentsState.userSub}
      onSelectSport={tournamentsState.selectSport}
      onRetry={tournamentsState.retry}
      onRetrySports={tournamentsState.retrySports}
      onSelectTournament={setSelectedTournament}
      onBackToMenu={handleBackToMenu}
    />
  );
};

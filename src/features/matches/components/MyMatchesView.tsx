import React from "react";
import { useDispatch } from "react-redux";
import { navigateToHub } from "../../../store/slices/navigationSlice";
import { MatchReportModal } from "./MatchReportModal";
import { MyMatchCard, type MatchCardAction } from "./MyMatchCard";
import { ShareMatchDialog } from "./ShareMatchDialog";
import { UntrackTeamDialog } from "./UntrackTeamDialog";
import { useMyMatches } from "../hooks/useMyMatches";
import { useShareMatchDialog } from "../hooks/useShareMatchDialog";
import { useUntrackTeamDialog } from "../hooks/useUntrackTeamDialog";
import {
  MY_MATCHES_EMPTY_HINT,
  type GroupedTrackedMatch,
} from "../utils/myMatchesHelpers";

interface MyMatchesListProps {
  isLoading: boolean;
  hasError: boolean;
  matches: readonly GroupedTrackedMatch[];
  untrackingMatchIds: ReadonlySet<string>;
  onViewReport: MatchCardAction;
  onShare: MatchCardAction;
  onUntrack: MatchCardAction;
}

const MyMatchesList: React.FC<MyMatchesListProps> = ({
  isLoading,
  hasError,
  matches,
  untrackingMatchIds,
  onViewReport,
  onShare,
  onUntrack,
}) => {
  if (isLoading) {
    return (
      <div className="flex-1 flex items-center justify-center text-xs text-gray-500">
        Loading tracked matches...
      </div>
    );
  }

  if (matches.length === 0) {
    if (hasError) return null;

    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-gray-500 space-y-3">
        <div className="text-xs">No tracked matches found.</div>
        <p className="text-[11px] text-gray-600">{MY_MATCHES_EMPTY_HINT}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3 flex-1 overflow-y-auto pr-0.5">
      {matches.map((match) => (
        <MyMatchCard
          key={match.id}
          match={match}
          isUntracking={untrackingMatchIds.has(match.id)}
          onViewReport={onViewReport}
          onShare={onShare}
          onUntrack={onUntrack}
        />
      ))}
    </div>
  );
};

export const MyMatchesView: React.FC = () => {
  const dispatch = useDispatch();
  const myMatches = useMyMatches();
  const share = useShareMatchDialog();
  const untrack = useUntrackTeamDialog(myMatches.untrackTeam);

  const { activeReport } = myMatches;
  const isModalOpen =
    share.target !== null || untrack.target !== null || activeReport !== null;

  return (
    <div className="w-full max-w-sm mx-auto flex flex-col flex-1 p-4 bg-gray-950 text-gray-100 overflow-y-auto">
      <div inert={isModalOpen} className="flex flex-col flex-1 min-h-0">
        <header className="flex items-center justify-between pb-3 border-b border-gray-800 mb-4">
          <h2 className="text-sm font-black uppercase text-emerald-400 tracking-wider">
            My Tracked Matches
          </h2>
          <button
            type="button"
            onClick={() => dispatch(navigateToHub())}
            className="text-xs bg-gray-900 hover:bg-gray-800 text-gray-300 px-3 py-1 rounded border border-gray-700 transition-colors"
          >
            Back to Menu
          </button>
        </header>

        {myMatches.errorMessage && (
          <div
            role="alert"
            className="mb-3 p-2 text-xs bg-red-900/50 border border-red-800 text-red-200 rounded text-center font-medium"
          >
            {myMatches.errorMessage}
          </div>
        )}

        <MyMatchesList
          isLoading={myMatches.isLoading}
          hasError={myMatches.errorMessage !== null}
          matches={myMatches.matches}
          untrackingMatchIds={myMatches.untrackingMatchIds}
          onViewReport={(match) => void myMatches.openReport(match)}
          onShare={share.open}
          onUntrack={untrack.requestUntrack}
        />
      </div>

      {share.target && (
        <ShareMatchDialog
          match={share.target}
          selectedTeamId={share.selectedTeamId}
          email={share.email}
          isSharing={share.isSharing}
          error={share.error}
          success={share.success}
          onSelectTeam={share.selectTeam}
          onEmailChange={share.changeEmail}
          onSubmit={() => void share.submit()}
          onClose={share.close}
        />
      )}

      {untrack.target && (
        <UntrackTeamDialog
          match={untrack.target}
          selectedTeamId={untrack.selectedTeamId}
          onSelectTeam={untrack.selectTeam}
          onConfirm={untrack.confirm}
          onClose={untrack.close}
        />
      )}

      {activeReport && (
        <MatchReportModal
          isOpen
          matchId={activeReport.matchId}
          teamId={activeReport.teamId}
          teamName={activeReport.teamName}
          guestTeamId={activeReport.guestTeamId}
          guestTeamName={activeReport.guestTeamName}
          playground={activeReport.playground}
          shotMap={activeReport.shotMap}
          reviewVideoUrl={activeReport.reviewVideoUrl}
          onClose={myMatches.closeReport}
        />
      )}
    </div>
  );
};

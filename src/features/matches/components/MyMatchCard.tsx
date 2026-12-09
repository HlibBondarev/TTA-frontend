import React from "react";
import {
  formatMatchDate,
  formatMatchMetadata,
  getTrackedTeamsForMatch,
  type GroupedTrackedMatch,
  type TrackedTeamSide,
} from "../utils/myMatchesHelpers";

export type MatchCardAction = (match: GroupedTrackedMatch) => void;

export interface MyMatchCardProps {
  match: GroupedTrackedMatch;
  isUntracking: boolean;
  onViewReport: MatchCardAction;
  onShare: MatchCardAction;
  onUntrack: MatchCardAction;
}

const TRACKED_TEAM_CLASS =
  "border-emerald-500 text-emerald-300 ring-1 ring-emerald-500/30";

interface TeamBadgeProps {
  side: TrackedTeamSide;
  teamName: string;
  isTracked: boolean;
  untrackedClassName: string;
}

const TeamBadge: React.FC<TeamBadgeProps> = ({
  side,
  teamName,
  isTracked,
  untrackedClassName,
}) => (
  <div
    className={`p-1.5 bg-black/30 rounded border truncate ${
      isTracked ? TRACKED_TEAM_CLASS : untrackedClassName
    }`}
  >
    <span className="text-[9px] uppercase text-gray-500 block font-normal">
      {side} {isTracked && "(Tracked)"}
    </span>
    {teamName}
  </div>
);

interface MatchCardDetailsProps {
  tournamentName: string;
  metadata: string;
}

const MatchCardDetails: React.FC<MatchCardDetailsProps> = ({
  tournamentName,
  metadata,
}) => {
  if (!tournamentName && !metadata) return null;

  return (
    <div className="flex justify-between items-center gap-2 text-[10px]">
      {tournamentName && (
        <span className="truncate font-semibold text-gray-300">
          {tournamentName}
        </span>
      )}
      {metadata && (
        <span className="shrink-0 text-gray-500 ml-auto">{metadata}</span>
      )}
    </div>
  );
};

/**
 * Card of a finalized match: one card per match, highlighting every tracked team.
 */
export const MyMatchCard: React.FC<MyMatchCardProps> = ({
  match,
  isUntracking,
  onViewReport,
  onShare,
  onUntrack,
}) => {
  const hasTrackedTeams = getTrackedTeamsForMatch(match).length > 0;

  return (
    <div className="p-3 bg-gray-900 border border-gray-800 rounded-xl space-y-2.5 shadow-md">
      {/* Date & Score Header */}
      <div className="flex justify-between items-center text-[11px] text-gray-400 border-b border-gray-800/60 pb-1.5">
        <span>{formatMatchDate(match.scheduledAt)}</span>
        <span className="font-mono font-bold text-xs text-emerald-400">
          {match.homeScore} : {match.guestScore}
        </span>
      </div>

      <MatchCardDetails
        tournamentName={match.tournamentName?.trim() ?? ""}
        metadata={formatMatchMetadata(match)}
      />

      {/* Teams Display */}
      <div className="grid grid-cols-2 gap-2 text-xs font-bold text-center">
        <TeamBadge
          side="Home"
          teamName={match.homeTeamName}
          isTracked={match.trackedTeamIds.includes(match.homeTeamId)}
          untrackedClassName="border-gray-800 text-indigo-300"
        />
        <TeamBadge
          side="Guest"
          teamName={match.guestTeamName}
          isTracked={match.trackedTeamIds.includes(match.guestTeamId)}
          untrackedClassName="border-gray-800 text-emerald-300"
        />
      </div>

      {/* Action Buttons */}
      <div className="flex items-center gap-1.5 pt-1">
        <button
          type="button"
          onClick={() => onViewReport(match)}
          disabled={!hasTrackedTeams}
          className="flex-1 py-1.5 bg-emerald-700/80 hover:bg-emerald-600 disabled:opacity-40 text-white font-bold text-[11px] rounded transition-colors"
        >
          View Report
        </button>
        <button
          type="button"
          onClick={() => onShare(match)}
          disabled={!hasTrackedTeams}
          className="px-2.5 py-1.5 bg-indigo-950 hover:bg-indigo-900 disabled:opacity-40 text-indigo-200 border border-indigo-700/60 font-semibold text-[11px] rounded transition-colors"
        >
          Share
        </button>
        <button
          type="button"
          onClick={() => onUntrack(match)}
          disabled={isUntracking || !hasTrackedTeams}
          className="px-2.5 py-1.5 bg-red-950/60 hover:bg-red-900 disabled:opacity-40 text-red-300 border border-red-800/80 font-semibold text-[11px] rounded transition-colors"
        >
          Untrack
        </button>
      </div>
    </div>
  );
};

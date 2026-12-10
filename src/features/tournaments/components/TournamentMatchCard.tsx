import React, { useId } from "react";
import type {
  MatchLineupResponse,
  MatchWithDetailsResponse,
} from "../../../services/tournamentService";
import {
  formatMatchNumber,
  formatMatchSchedule,
  formatMatchScore,
  getTeamLabel,
  GUEST_TEAM_FALLBACK,
  hasFinalScore,
  HOME_TEAM_FALLBACK,
} from "../utils/tournamentHelpers";
import {
  getTrackingBlockReason,
  type MatchLineups,
} from "../utils/trackingHelpers";
import type { LazyResourceEntry } from "../hooks/useLazyResource";
import type { TrackingSubmission } from "../hooks/useTournamentMatchTracking";
import { PlayerList } from "./PlayerList";
import { ErrorState, LoadingState } from "./TournamentStatus";

export type TrackTeamHandler = (
  match: MatchWithDetailsResponse,
  teamId: string,
  lineupSize: number,
) => void;

export interface TournamentMatchCardProps {
  match: MatchWithDetailsResponse;
  isExpanded: boolean;
  lineupEntry?: LazyResourceEntry<MatchLineups>;
  /** Whether the user may launch TTA tracking: the tournament organizer or a global admin. */
  canTrack: boolean;
  hasUnfinishedMatch: boolean;
  submitting: TrackingSubmission | null;
  onToggle: (match: MatchWithDetailsResponse) => void;
  onRetryLineups: (match: MatchWithDetailsResponse) => void;
  onTrack: TrackTeamHandler;
}

interface TrackTeamActionProps {
  teamName: string;
  teamId: string;
  lineupSize: number;
  match: MatchWithDetailsResponse;
  hasUnfinishedMatch: boolean;
  submitting: TrackingSubmission | null;
  onTrack: TrackTeamHandler;
}

const TrackTeamAction: React.FC<TrackTeamActionProps> = ({
  teamName,
  teamId,
  lineupSize,
  match,
  hasUnfinishedMatch,
  submitting,
  onTrack,
}) => {
  const reasonId = useId();
  const blockReason = getTrackingBlockReason(
    hasUnfinishedMatch,
    lineupSize,
    teamName,
  );
  const isThisSubmitting =
    submitting !== null &&
    submitting.matchId === match.id &&
    submitting.teamId === teamId;
  const isDisabled = submitting !== null || blockReason !== null;

  return (
    <>
      <button
        type="button"
        disabled={isDisabled}
        aria-describedby={blockReason ? reasonId : undefined}
        onClick={() => onTrack(match, teamId, lineupSize)}
        className="w-full py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-black uppercase text-[10px] rounded-xl transition-colors tracking-wider cursor-pointer"
      >
        {isThisSubmitting ? "Starting tracking..." : `Track ${teamName}`}
      </button>
      {blockReason && (
        <p id={reasonId} className="text-[10px] text-amber-300">
          {blockReason}
        </p>
      )}
    </>
  );
};

interface TeamLineupSectionProps extends Omit<
  TrackTeamActionProps,
  "lineupSize"
> {
  title: string;
  lineup: readonly MatchLineupResponse[];
  canTrack: boolean;
}

/**
 * Read-only team lineup; the tracking action is rendered only for users allowed to track.
 */
const TeamLineupSection: React.FC<TeamLineupSectionProps> = ({
  title,
  lineup,
  canTrack,
  ...actionProps
}) => (
  <section
    aria-label={`${title}: ${actionProps.teamName}`}
    className="space-y-1.5"
  >
    <h4 className="text-[10px] uppercase font-bold text-gray-400">
      {title}{" "}
      <span className="text-gray-200 normal-case">{actionProps.teamName}</span>
    </h4>
    <PlayerList
      label={`${title} players`}
      players={lineup}
      emptyMessage="No lineup submitted."
    />
    {canTrack && (
      <TrackTeamAction lineupSize={lineup.length} {...actionProps} />
    )}
  </section>
);

type MatchLineupsPanelProps = Omit<
  TournamentMatchCardProps,
  "isExpanded" | "onToggle"
>;

const MatchLineupsPanel: React.FC<MatchLineupsPanelProps> = ({
  match,
  lineupEntry,
  onRetryLineups,
  ...trackingProps
}) => {
  if (lineupEntry?.status === "error") {
    return (
      <ErrorState
        message={lineupEntry.error ?? "Failed to load match lineups."}
        onRetry={() => onRetryLineups(match)}
      />
    );
  }
  if (lineupEntry?.status !== "success" || !lineupEntry.data) {
    return <LoadingState message="Loading lineups..." />;
  }

  return (
    <div className="grid grid-cols-1 gap-3">
      <TeamLineupSection
        title="Home Lineup"
        teamName={getTeamLabel(match.homeTeamName, HOME_TEAM_FALLBACK)}
        teamId={match.homeTeamId ?? ""}
        lineup={lineupEntry.data.home}
        match={match}
        {...trackingProps}
      />
      <TeamLineupSection
        title="Guest Lineup"
        teamName={getTeamLabel(match.guestTeamName, GUEST_TEAM_FALLBACK)}
        teamId={match.guestTeamId ?? ""}
        lineup={lineupEntry.data.guest}
        match={match}
        {...trackingProps}
      />
    </div>
  );
};

/**
 * Read-only tournament match summary which expands into Home/Guest lineups and tracking actions.
 */
export const TournamentMatchCard: React.FC<TournamentMatchCardProps> = ({
  isExpanded,
  onToggle,
  ...panelProps
}) => {
  const panelId = useId();
  const { match } = panelProps;
  const isFinal = hasFinalScore(match);

  return (
    <li className="bg-gray-900 border border-gray-800 rounded-xl overflow-hidden">
      <button
        type="button"
        aria-expanded={isExpanded}
        aria-controls={panelId}
        onClick={() => onToggle(match)}
        className="w-full p-3 text-left hover:bg-gray-800 transition-colors cursor-pointer"
      >
        <div className="flex items-center justify-between gap-2 text-[10px] text-gray-400">
          <span className="font-bold uppercase text-purple-300">
            {formatMatchNumber(match.matchNumber)}
          </span>
          <span>{formatMatchSchedule(match.scheduledAt)}</span>
        </div>
        {match.venue && (
          <div className="text-[10px] text-gray-500">{match.venue}</div>
        )}
        <div className="mt-1 flex items-center justify-between gap-2 text-xs">
          <span className="flex-1 min-w-0 truncate font-semibold text-white">
            {getTeamLabel(match.homeTeamName, HOME_TEAM_FALLBACK)} vs{" "}
            {getTeamLabel(match.guestTeamName, GUEST_TEAM_FALLBACK)}
          </span>
          <span
            className={
              isFinal
                ? "shrink-0 font-mono font-bold text-emerald-300"
                : "shrink-0 px-2 py-0.5 text-[10px] uppercase font-bold bg-gray-800 text-gray-300 rounded"
            }
          >
            {formatMatchScore(match)}
          </span>
        </div>
      </button>
      {isExpanded && (
        <div id={panelId} className="p-3 pt-0">
          <MatchLineupsPanel {...panelProps} />
        </div>
      )}
    </li>
  );
};

import { useState } from "react";
import {
  getTrackedTeamsForMatch,
  type GroupedTrackedMatch,
} from "../utils/myMatchesHelpers";

export type UntrackTeamHandler = (
  match: GroupedTrackedMatch,
  teamId: string,
) => Promise<void>;

export interface UntrackTeamDialogState {
  /** Dual-team match awaiting the team choice; `null` while closed. */
  target: GroupedTrackedMatch | null;
  selectedTeamId: string;
  /** Untracks a single tracked team directly, or opens the team picker. */
  requestUntrack: (match: GroupedTrackedMatch) => void;
  selectTeam: (teamId: string) => void;
  confirm: () => void;
  close: () => void;
}

/**
 * Untrack workflow of a match card: a single tracked team is untracked
 * immediately, while a match with both teams tracked asks which team to untrack.
 */
export const useUntrackTeamDialog = (
  onUntrack: UntrackTeamHandler,
): UntrackTeamDialogState => {
  const [target, setTarget] = useState<GroupedTrackedMatch | null>(null);
  const [selectedTeamId, setSelectedTeamId] = useState("");

  const requestUntrack = (match: GroupedTrackedMatch) => {
    const [primaryTeam, ...otherTeams] = getTrackedTeamsForMatch(match);
    if (!primaryTeam) return;

    if (otherTeams.length === 0) {
      void onUntrack(match, primaryTeam.teamId);
      return;
    }

    setSelectedTeamId(primaryTeam.teamId);
    setTarget(match);
  };

  const confirm = () => {
    if (!target || !selectedTeamId) return;
    setTarget(null);
    void onUntrack(target, selectedTeamId);
  };

  return {
    target,
    selectedTeamId,
    requestUntrack,
    selectTeam: setSelectedTeamId,
    confirm,
    close: () => setTarget(null),
  };
};

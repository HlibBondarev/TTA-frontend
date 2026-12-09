import React, { useId } from "react";
import { ModalDialog } from "./ModalDialog";
import { TrackedTeamSelect } from "./TrackedTeamSelect";
import {
  getTrackedTeamsForMatch,
  type GroupedTrackedMatch,
} from "../utils/myMatchesHelpers";

export interface UntrackTeamDialogProps {
  match: GroupedTrackedMatch;
  selectedTeamId: string;
  onSelectTeam: (teamId: string) => void;
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * Asks which tracked team to untrack when both teams of a match are tracked.
 */
export const UntrackTeamDialog: React.FC<UntrackTeamDialogProps> = ({
  match,
  selectedTeamId,
  onSelectTeam,
  onConfirm,
  onClose,
}) => {
  const titleId = useId();
  const trackedTeams = getTrackedTeamsForMatch(match);

  return (
    <ModalDialog
      isOpen
      onClose={onClose}
      titleId={titleId}
      title="Untrack Team"
      titleClassName="text-red-400"
      maxWidthClass="max-w-xs"
    >
      <div className="space-y-3">
        <p className="text-[11px] text-gray-400">
          Both teams of {match.homeTeamName} vs {match.guestTeamName} are
          tracked. Choose which team to stop tracking; the other team stays
          tracked.
        </p>

        <TrackedTeamSelect
          label="Team to untrack"
          teams={trackedTeams}
          value={selectedTeamId}
          onChange={onSelectTeam}
        />

        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={onConfirm}
            disabled={!selectedTeamId}
            className="flex-1 py-2 bg-red-700 hover:bg-red-600 disabled:bg-gray-800 text-white font-bold text-xs rounded"
          >
            Confirm Untrack
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 font-semibold text-xs rounded"
          >
            Cancel
          </button>
        </div>
      </div>
    </ModalDialog>
  );
};

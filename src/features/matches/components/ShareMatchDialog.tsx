import React, { useId } from "react";
import { ModalDialog } from "./ModalDialog";
import { TrackedTeamSelect } from "./TrackedTeamSelect";
import {
  formatTrackedTeamLabel,
  getTrackedTeamsForMatch,
  type GroupedTrackedMatch,
  type TrackedTeamOption,
} from "../utils/myMatchesHelpers";

export interface ShareMatchDialogProps {
  match: GroupedTrackedMatch;
  selectedTeamId: string;
  email: string;
  isSharing: boolean;
  error: string | null;
  success: string | null;
  onSelectTeam: (teamId: string) => void;
  onEmailChange: (email: string) => void;
  onSubmit: () => void;
  onClose: () => void;
}

interface SharedTeamFieldProps {
  teams: readonly TrackedTeamOption[];
  selectedTeamId: string;
  disabled: boolean;
  onSelectTeam: (teamId: string) => void;
}

/**
 * Team picker when both teams are tracked; otherwise the single tracked team
 * is shared directly and only named.
 */
const SharedTeamField: React.FC<SharedTeamFieldProps> = ({
  teams,
  selectedTeamId,
  disabled,
  onSelectTeam,
}) => {
  if (teams.length > 1) {
    return (
      <TrackedTeamSelect
        label="Team to share"
        teams={teams}
        value={selectedTeamId}
        disabled={disabled}
        onChange={onSelectTeam}
      />
    );
  }

  const [team] = teams;
  if (!team) return null;

  return (
    <p className="text-[11px] text-gray-300">
      Shared team:{" "}
      <span className="font-bold">{formatTrackedTeamLabel(team)}</span>
    </p>
  );
};

/**
 * Shares the tracking link of a tracked team with another user by email.
 */
export const ShareMatchDialog: React.FC<ShareMatchDialogProps> = ({
  match,
  selectedTeamId,
  email,
  isSharing,
  error,
  success,
  onSelectTeam,
  onEmailChange,
  onSubmit,
  onClose,
}) => {
  const titleId = useId();
  const emailInputId = useId();
  const trackedTeams = getTrackedTeamsForMatch(match);

  const handleSubmit = (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    onSubmit();
  };

  return (
    <ModalDialog
      isOpen
      onClose={onClose}
      titleId={titleId}
      title="Share Match with User"
      titleClassName="text-indigo-400"
      maxWidthClass="max-w-xs"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <p className="text-[11px] text-gray-400">
          Enter target user email to grant tracking access.
        </p>

        {error && (
          <div
            role="alert"
            className="p-2 text-[11px] bg-red-900/50 border border-red-800 text-red-200 rounded"
          >
            {error}
          </div>
        )}
        {success && (
          <output className="block p-2 text-[11px] bg-emerald-900/50 border border-emerald-800 text-emerald-200 rounded">
            {success}
          </output>
        )}

        <SharedTeamField
          teams={trackedTeams}
          selectedTeamId={selectedTeamId}
          disabled={isSharing}
          onSelectTeam={onSelectTeam}
        />

        <div className="space-y-1">
          <label
            htmlFor={emailInputId}
            className="block text-[10px] uppercase font-bold text-gray-400"
          >
            User email
          </label>
          <input
            id={emailInputId}
            type="email"
            required
            value={email}
            onChange={(e) => onEmailChange(e.target.value)}
            placeholder="user@example.com"
            className="w-full px-3 py-2 bg-gray-950 border border-gray-700 rounded text-xs text-white focus:outline-none focus:border-indigo-500"
          />
        </div>

        <div className="flex gap-2 pt-1">
          <button
            type="submit"
            disabled={isSharing || !email.trim() || !selectedTeamId}
            className="flex-1 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:bg-gray-800 text-white font-bold text-xs rounded"
          >
            {isSharing ? "Sharing..." : "Confirm Share"}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 font-semibold text-xs rounded"
          >
            Cancel
          </button>
        </div>
      </form>
    </ModalDialog>
  );
};

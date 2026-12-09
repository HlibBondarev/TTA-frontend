import React, { useId } from "react";
import {
  formatTrackedTeamLabel,
  type TrackedTeamOption,
} from "../utils/myMatchesHelpers";

export interface TrackedTeamSelectProps {
  label: string;
  teams: readonly TrackedTeamOption[];
  value: string;
  disabled?: boolean;
  onChange: (teamId: string) => void;
}

/**
 * Labelled picker of the tracked teams of a match.
 */
export const TrackedTeamSelect: React.FC<TrackedTeamSelectProps> = ({
  label,
  teams,
  value,
  disabled = false,
  onChange,
}) => {
  const selectId = useId();

  return (
    <div className="space-y-1">
      <label
        htmlFor={selectId}
        className="block text-[10px] uppercase font-bold text-gray-400"
      >
        {label}
      </label>
      <select
        id={selectId}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-3 py-2 bg-gray-950 border border-gray-700 rounded text-xs text-white focus:outline-none focus:border-indigo-500 disabled:opacity-50"
      >
        {teams.map((team) => (
          <option key={team.teamId} value={team.teamId}>
            {formatTrackedTeamLabel(team)}
          </option>
        ))}
      </select>
    </div>
  );
};

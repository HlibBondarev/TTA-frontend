import React from "react";
import { formatPlayerName } from "../utils/tournamentHelpers";

export interface PlayerListItem {
  id?: string;
  number?: number;
  firstName?: string | null;
  lastName?: string | null;
  positionName?: string | null;
}

export interface PlayerListProps {
  label: string;
  players: readonly PlayerListItem[];
  emptyMessage: string;
}

const formatCapNumber = (value?: number): string =>
  typeof value === "number" && Number.isFinite(value) ? String(value) : "–";

/**
 * Read-only list of players showing cap number, full name and position.
 */
export const PlayerList: React.FC<PlayerListProps> = ({
  label,
  players,
  emptyMessage,
}) => {
  if (players.length === 0) {
    return <p className="text-[11px] text-gray-500 py-1">{emptyMessage}</p>;
  }

  return (
    <ul aria-label={label} className="space-y-1">
      {players.map((player, index) => (
        <li
          key={player.id ?? `${label}-${String(index)}`}
          className="flex items-center gap-2 px-2 py-1 bg-gray-950/60 rounded-lg text-[11px]"
        >
          <span className="w-7 shrink-0 font-mono font-bold text-blue-300">
            #{formatCapNumber(player.number)}
          </span>
          <span className="flex-1 min-w-0 truncate text-gray-100">
            {formatPlayerName(player)}
          </span>
          {player.positionName && (
            <span className="shrink-0 text-[10px] text-gray-400">
              {player.positionName}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
};

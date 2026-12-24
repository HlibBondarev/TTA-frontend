import React from "react";
import { formatPlayerName } from "../../tournaments/utils/tournamentHelpers";
import type { CapColor } from "../types/studioEngineTypes";
import type { PlayerStatus } from "../utils/rosterStatusUtils";
import type { BoardPlayer } from "../utils/teamBoardUtils";
import { StudioBadge } from "./StudioControls";

const CAP_CLASSES: Readonly<Record<CapColor, string>> = {
  white: "bg-gray-100 text-gray-900",
  blue: "bg-blue-700 text-white",
};

/** Round badge with a cap number in the color of the team. */
export const CapNumber: React.FC<{ capColor: CapColor; capNumber: number }> = ({
  capColor,
  capNumber,
}) => (
  <span
    className={`flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-black ${CAP_CLASSES[capColor]}`}
  >
    {capNumber}
  </span>
);

const StatusBadge: React.FC<{ status: PlayerStatus }> = ({ status }) => {
  if (status.kind === "EXCLUDED") {
    return (
      <StudioBadge tone="warning">
        {`EX ${Math.ceil(status.remainingSec)}s`}
      </StudioBadge>
    );
  }
  return status.kind === "DISQUALIFIED" ? (
    <StudioBadge tone="error">DQ</StudioBadge>
  ) : null;
};

export interface CapPillProps {
  player: BoardPlayer;
  capColor: CapColor;
  /** What a click does. */
  hint: string;
  /** Set for players who can be selected. */
  isSelected?: boolean;
  isDisabled?: boolean;
  onClick: () => void;
}

/** One player of a board, with everything that matters at the moment. */
export const CapPill: React.FC<CapPillProps> = ({
  player,
  capColor,
  hint,
  isSelected,
  isDisabled = false,
  onClick,
}) => (
  <button
    type="button"
    title={`${formatPlayerName(player)} · ${hint}`}
    aria-pressed={isSelected}
    disabled={isDisabled}
    onClick={onClick}
    className={`flex w-full items-center gap-1.5 rounded-lg border px-1.5 py-1 text-left text-xs text-gray-100 enabled:cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
      isSelected
        ? "border-amber-400 bg-amber-950/70"
        : "border-gray-700 bg-gray-950/60 enabled:hover:border-gray-500"
    }`}
  >
    <CapNumber capColor={capColor} capNumber={player.capNumber} />{" "}
    {/* A name that is too long takes two lines, of which only the one with the last name is seen. */}
    <span className="flex h-4 min-w-0 flex-1 flex-wrap content-end gap-x-1 overflow-hidden">
      <span>{player.firstName}</span>{" "}
      <span className="max-w-full truncate">{player.lastName}</span>
    </span>{" "}
    {player.isGoalkeeper && <StudioBadge tone="info">GK</StudioBadge>}{" "}
    <StatusBadge status={player.status} />
  </button>
);

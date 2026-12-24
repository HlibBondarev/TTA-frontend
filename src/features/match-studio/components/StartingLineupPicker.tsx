import React, { useState } from "react";
import type { StarterSuggestion, TeamBoard } from "../utils/teamBoardUtils";
import { CapPill } from "./CapPill";
import { StudioBadge, StudioButton } from "./StudioControls";

export interface StartingLineupPickerProps {
  board: TeamBoard;
  suggestion: StarterSuggestion;
  onConfirm: (lineupIds: readonly string[]) => void;
}

/** Chooses who starts a period; mount it anew (`key`) for another period. */
export const StartingLineupPicker: React.FC<StartingLineupPickerProps> = ({
  board,
  suggestion,
  onConfirm,
}) => {
  const { players, capColor, activeLimit, scope } = board;
  const { initialIds, previousIds, previousPeriodNumber } = suggestion;
  // Until somebody is chosen, the goalkeeper follows the one of the project.
  const [chosenIds, setChosenIds] = useState<readonly string[] | null>(null);
  // A new analysis may disqualify somebody who is chosen already.
  const eligibleIds = new Set(
    players
      .filter((player) => player.status.kind !== "DISQUALIFIED")
      .map((player) => player.lineupId),
  );
  const lineupIds = (chosenIds ?? initialIds).filter((lineupId) =>
    eligibleIds.has(lineupId),
  );
  const isFull = lineupIds.length >= activeLimit;

  const toggle = (lineupId: string) =>
    setChosenIds(
      lineupIds.includes(lineupId)
        ? lineupIds.filter((id) => id !== lineupId)
        : [...lineupIds, lineupId],
    );

  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-xs font-bold text-gray-200">
        {`Who starts period ${scope.period.periodNumber}? `}
        <StudioBadge
          tone={lineupIds.length === activeLimit ? "success" : "warning"}
        >
          {`Chosen ${lineupIds.length}/${activeLimit}`}
        </StudioBadge>
      </legend>
      {previousPeriodNumber !== null && (
        <StudioButton
          className="w-full"
          disabled={previousIds.length === 0}
          title="Without players who may not play any more"
          onClick={() => setChosenIds(previousIds)}
        >
          {`Copy P${previousPeriodNumber} ending ${activeLimit}`}
        </StudioButton>
      )}
      <div className="grid grid-cols-1 gap-1 xl:grid-cols-2">
        {players.map((player) => {
          const isChosen = lineupIds.includes(player.lineupId);
          const isEligible = eligibleIds.has(player.lineupId);
          return (
            <CapPill
              key={player.lineupId}
              player={player}
              capColor={capColor}
              hint={isChosen ? "Leave out" : "Choose"}
              isSelected={isChosen}
              isDisabled={!isChosen && (isFull || !isEligible)}
              onClick={() => toggle(player.lineupId)}
            />
          );
        })}
      </div>
      <StudioButton
        variant="primary"
        className="w-full"
        disabled={lineupIds.length === 0 || lineupIds.length > activeLimit}
        onClick={() => onConfirm(lineupIds)}
      >
        {`Set Starting ${activeLimit}`}
      </StudioButton>
    </fieldset>
  );
};

import React from "react";
import type { SubstitutionEditor } from "../hooks/useSubstitutionEditor";
import type { CapColor } from "../types/studioEngineTypes";
import { SIDE_LABELS } from "../utils/lineupUtils";
import type {
  BoardPlayer,
  StarterSuggestion,
  TeamBoard,
} from "../utils/teamBoardUtils";
import { formatVideoTime, type PeriodBounds } from "../utils/videoTimeUtils";
import { CapPill } from "./CapPill";
import { PeriodSelector } from "./PeriodSelector";
import { StartingLineupPicker } from "./StartingLineupPicker";
import {
  StudioBadge,
  StudioButton,
  StudioNotice,
  StudioPanel,
  type StudioTone,
} from "./StudioControls";

const CAP_COLOR_LABELS: Readonly<Record<CapColor, string>> = {
  white: "White caps",
  blue: "Blue caps",
};

/** Too few players are normal while a team is a man down; too many are a mistake. */
const getCountTone = (count: number, limit: number): StudioTone => {
  if (count > limit) return "error";
  return count < limit ? "warning" : "success";
};

const PlayerGroup: React.FC<{ title: string; children: React.ReactNode }> = ({
  title,
  children,
}) => (
  <fieldset>
    <legend className="mb-1 text-[11px] font-bold uppercase text-gray-400">
      {title}
    </legend>
    <div className="grid grid-cols-1 gap-1 xl:grid-cols-2">{children}</div>
  </fieldset>
);

interface BoardProps {
  board: TeamBoard;
  editor: SubstitutionEditor;
}

/** Player in the water; one who is disqualified can be taken out at the time of the foul. */
const PlayerInWater: React.FC<BoardProps & { player: BoardPlayer }> = ({
  board,
  editor,
  player,
}) => {
  const { status, lineupId } = player;
  return (
    <div className="space-y-1">
      <CapPill
        player={player}
        capColor={board.capColor}
        hint="Select the player who leaves"
        isSelected={editor.getSelected(board)?.lineupId === lineupId}
        onClick={() => editor.pressPlayer(board, player)}
      />
      {status.kind === "DISQUALIFIED" && (
        <StudioButton
          variant="danger"
          className="w-full"
          onClick={() => editor.takeOutAtDisqualification(board, player)}
        >
          {`Out at DQ (${formatVideoTime(Math.max(0, status.dqVideoTimeSec))})`}
        </StudioButton>
      )}
    </div>
  );
};

const PlayerBoards: React.FC<BoardProps> = ({ board, editor }) => {
  const { players, capColor, scope } = board;
  const selected = editor.getSelected(board);
  return (
    <>
      <PlayerGroup title="In the water">
        {players
          .filter((player) => player.isInWater)
          .map((player) => (
            <PlayerInWater
              key={player.lineupId}
              board={board}
              editor={editor}
              player={player}
            />
          ))}
      </PlayerGroup>
      <StudioButton
        className="w-full"
        disabled={!selected}
        onClick={() => editor.takeOutSelected(board)}
      >
        {selected ? `Remove #${selected.capNumber} (Out)` : "Remove (Out)"}
      </StudioButton>
      <PlayerGroup title="Bench">
        {players
          .filter((player) => !player.isInWater)
          .map((player) => (
            <CapPill
              key={player.lineupId}
              player={player}
              capColor={capColor}
              hint={
                selected
                  ? `Swap with #${selected.capNumber}`
                  : "Send into the water without taking anybody out"
              }
              isDisabled={player.status.kind === "DISQUALIFIED"}
              onClick={() => editor.pressPlayer(board, player)}
            />
          ))}
      </PlayerGroup>
      <StudioButton
        className="w-full"
        onClick={() => editor.clearPeriod(board)}
      >
        {`Clear P${scope.period.periodNumber}`}
      </StudioButton>
    </>
  );
};

export interface TeamCapBoardProps extends BoardProps {
  periods: readonly PeriodBounds[];
  suggestion: StarterSuggestion;
  onSeek: (timeSec: number) => void;
}

/** Players of one team at the moment that the video shows. */
export const TeamCapBoard: React.FC<TeamCapBoardProps> = ({
  board,
  editor,
  periods,
  suggestion,
  onSeek,
}) => {
  const { side, teamName, capColor, scope, activeCount, activeLimit } = board;
  const { period } = scope;
  const errorMessage = editor.getError(board);
  return (
    <StudioPanel
      title={teamName}
      description={SIDE_LABELS[side]}
      actions={
        <StudioBadge tone={capColor === "blue" ? "info" : "neutral"}>
          {CAP_COLOR_LABELS[capColor]}
        </StudioBadge>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PeriodSelector
          label={`Period of ${teamName}`}
          periods={periods}
          period={period}
          onSeek={onSeek}
        />
        {board.hasLineup && (
          <StudioBadge tone={getCountTone(activeCount, activeLimit)}>
            {`Active ${activeCount}/${activeLimit}`}
          </StudioBadge>
        )}
      </div>
      {errorMessage && <StudioNotice tone="error">{errorMessage}</StudioNotice>}
      {board.hasLineup ? (
        <PlayerBoards board={board} editor={editor} />
      ) : (
        <StartingLineupPicker
          key={period.periodNumber}
          board={board}
          suggestion={suggestion}
          onConfirm={(lineupIds) => editor.setStarters(board, lineupIds)}
        />
      )}
    </StudioPanel>
  );
};

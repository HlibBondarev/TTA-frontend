import { useState } from "react";
import type { StudioPresence, TeamSide } from "../types/studioEngineTypes";
import type { StudioProjectEdits } from "../utils/projectEditUtils";
import {
  applyOutAtDisqualification,
  applyPlayerIn,
  applyPlayerOut,
  applyStartingLineup,
  applySubstitutionSwap,
  clampToRange,
  clearTeamPeriod,
  getCoveredRange,
  moveSubstitution,
  removeSubstitution,
  type PresenceChange,
  type SubstitutionEntry,
} from "../utils/presenceTimelineUtils";
import type { BoardPlayer, TeamBoard } from "../utils/teamBoardUtils";

export interface SubstitutionEditor {
  /** Why the last change on the board of a team was not possible. */
  getError: (board: TeamBoard) => string | null;
  /** Describes the change that `undo` takes back; `null` if there is none. */
  undoLabel: string | null;
  undo: () => void;
  /** Player in the water who leaves with the next click on the bench. */
  getSelected: (board: TeamBoard) => BoardPlayer | undefined;
  clearSelection: () => void;
  /** Selects a player in the water; sends a player from the bench into the water. */
  pressPlayer: (board: TeamBoard, player: BoardPlayer) => void;
  /** Takes the selected player out without a substitute. */
  takeOutSelected: (board: TeamBoard) => void;
  takeOutAtDisqualification: (board: TeamBoard, player: BoardPlayer) => void;
  setStarters: (board: TeamBoard, lineupIds: readonly string[]) => void;
  clearPeriod: (board: TeamBoard) => void;
  /** Moves a substitution; returns why that is not possible, or `null`. */
  moveEntry: (
    board: TeamBoard,
    entry: SubstitutionEntry,
    timeSec: number,
  ) => string | null;
  /** Moves a substitution to the moment that the video shows. */
  moveEntryToVideoTime: (
    board: TeamBoard,
    entry: SubstitutionEntry,
  ) => string | null;
  removeEntry: (board: TeamBoard, entry: SubstitutionEntry) => void;
}

interface HistoryStep {
  label: string;
  /** The presences before the change. */
  presences: StudioPresence[];
}

/** Describes a substitution with cap numbers, e.g. `#4 → #7`, `#4 out` or `#7 in`. */
export const describeEntry = (
  { players }: Pick<TeamBoard, "players">,
  { outgoing, incoming }: SubstitutionEntry,
): string => {
  const describeCap = (presence: StudioPresence | null) =>
    `#${players.find((player) => player.lineupId === presence?.matchLineupId)?.capNumber}`;
  if (outgoing && incoming) {
    return `${describeCap(outgoing)} → ${describeCap(incoming)}`;
  }
  return outgoing
    ? `${describeCap(outgoing)} out`
    : `${describeCap(incoming)} in`;
};

/**
 * Changes who is in the water, and takes changes back.
 *
 * All changes are edits of the project, so they are saved with it.
 *
 * @param readTimeSec - Reads the exact position of the video, where a substitution is placed.
 */
export function useSubstitutionEditor(
  presences: StudioPresence[],
  onEdit: (changes: StudioProjectEdits) => void,
  readTimeSec: () => number,
): SubstitutionEditor {
  const [selection, setSelection] = useState<
    Readonly<Partial<Record<TeamSide, string>>>
  >({});
  const [history, setHistory] = useState<readonly HistoryStep[]>([]);
  const [failure, setFailure] = useState<{
    side: TeamSide;
    message: string;
  } | null>(null);

  /** Makes a change; returns why that is not possible, or `null`. */
  const apply = (
    { teamName, scope }: TeamBoard,
    label: string,
    change: PresenceChange,
  ): string | null => {
    if ("error" in change) return change.error;
    const place = `${teamName}, P${scope.period.periodNumber}`;
    setHistory((current) => [
      ...current,
      { label: `${label} (${place})`, presences },
    ]);
    setFailure(null);
    setSelection({});
    onEdit({ presences: change.presences });
    return null;
  };

  /** Makes a change that was requested on the board, which also shows a failure. */
  const applyOnBoard = (
    board: TeamBoard,
    label: string,
    change: PresenceChange,
  ) => {
    const message = apply(board, label, change);
    if (message !== null) setFailure({ side: board.side, message });
  };

  const readBoardTime = ({ scope }: TeamBoard): number =>
    clampToRange(getCoveredRange(scope), readTimeSec());

  const getSelected = ({ side, players }: TeamBoard) =>
    players.find(
      (player) => player.isInWater && player.lineupId === selection[side],
    );

  const moveEntry: SubstitutionEditor["moveEntry"] = (board, entry, timeSec) =>
    apply(
      board,
      `Time of ${describeEntry(board, entry)}`,
      moveSubstitution(board.scope, entry, timeSec),
    );

  return {
    getError: ({ side }) => (failure?.side === side ? failure.message : null),
    undoLabel: history.at(-1)?.label ?? null,
    undo: () => {
      const step = history.at(-1);
      if (!step) return;
      setHistory(history.slice(0, -1));
      setFailure(null);
      setSelection({});
      onEdit({ presences: step.presences });
    },
    getSelected,
    clearSelection: () => {
      setSelection({});
      setFailure(null);
    },
    pressPlayer: (board, player) => {
      const { side, scope } = board;
      const { lineupId, capNumber } = player;
      const selected = getSelected(board);
      if (player.isInWater) {
        const isSelected = selected?.lineupId === lineupId;
        setSelection({
          ...selection,
          [side]: isSelected ? undefined : lineupId,
        });
        return;
      }
      const timeSec = readBoardTime(board);
      if (selected) {
        applyOnBoard(
          board,
          `#${selected.capNumber} → #${capNumber}`,
          applySubstitutionSwap(scope, selected.lineupId, lineupId, timeSec),
        );
      } else {
        applyOnBoard(
          board,
          `#${capNumber} in`,
          applyPlayerIn(scope, lineupId, timeSec),
        );
      }
    },
    takeOutSelected: (board) => {
      const selected = getSelected(board);
      if (!selected) return;
      applyOnBoard(
        board,
        `#${selected.capNumber} out`,
        applyPlayerOut(board.scope, selected.lineupId, readBoardTime(board)),
      );
    },
    takeOutAtDisqualification: (board, { capNumber, lineupId, status }) => {
      if (status.kind !== "DISQUALIFIED") return;
      applyOnBoard(
        board,
        `#${capNumber} out at DQ`,
        applyOutAtDisqualification(
          board.scope,
          lineupId,
          status.dqVideoTimeSec,
        ),
      );
    },
    setStarters: (board, lineupIds) =>
      applyOnBoard(
        board,
        "Starting lineup",
        applyStartingLineup(board.scope, lineupIds),
      ),
    clearPeriod: (board) =>
      applyOnBoard(board, "Clear period", clearTeamPeriod(board.scope)),
    moveEntry,
    moveEntryToVideoTime: (board, entry) =>
      moveEntry(board, entry, readTimeSec()),
    removeEntry: (board, entry) =>
      applyOnBoard(
        board,
        `Delete ${describeEntry(board, entry)}`,
        removeSubstitution(board.scope, entry),
      ),
  };
}

import React, { useEffect, useRef, useState } from "react";
import {
  describeEntry,
  type SubstitutionEditor,
} from "../hooks/useSubstitutionEditor";
import {
  getSubstitutionLog,
  type SubstitutionEntry,
} from "../utils/presenceTimelineUtils";
import type { TeamBoard } from "../utils/teamBoardUtils";
import { formatVideoTime, parseVideoTime } from "../utils/videoTimeUtils";
import {
  FIELD_CLASS,
  StudioBadge,
  StudioButton,
  StudioNotice,
  StudioPanel,
} from "./StudioControls";

interface EntryProps {
  board: TeamBoard;
  entry: SubstitutionEntry;
  editor: SubstitutionEditor;
}

/** Changes the time of a substitution to a typed one or to the one that the video shows. */
const EntryTimeEditor: React.FC<EntryProps & { onClose: () => void }> = ({
  board,
  entry,
  editor,
  onClose,
}) => {
  const initialText = formatVideoTime(entry.timeSec);
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(initialText);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const timeSec = parseVideoTime(text);

  useEffect(() => inputRef.current?.select(), []);

  const finish = (failure: string | null) => {
    setErrorMessage(failure);
    if (failure === null) onClose();
  };

  const save = (event: React.SubmitEvent) => {
    event.preventDefault();
    if (timeSec === null) return;
    // The text is rounded, so an unchanged one must not move the substitution.
    finish(
      text === initialText ? null : editor.moveEntry(board, entry, timeSec),
    );
  };

  return (
    <form onSubmit={save} className="flex flex-wrap items-center gap-1">
      <input
        ref={inputRef}
        aria-label="New time in the video"
        aria-invalid={timeSec === null}
        placeholder="m:ss.s"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
        }}
        className={`${FIELD_CLASS} max-w-20 font-mono`}
      />
      <StudioButton type="submit" variant="primary" disabled={timeSec === null}>
        Save Time
      </StudioButton>
      <StudioButton
        onClick={() => finish(editor.moveEntryToVideoTime(board, entry))}
      >
        Use Video Time
      </StudioButton>
      <StudioButton onClick={onClose}>Cancel</StudioButton>
      {errorMessage && <StudioNotice tone="error">{errorMessage}</StudioNotice>}
    </form>
  );
};

const LogEntry: React.FC<
  EntryProps & { onSeek: (timeSec: number) => void }
> = ({ board, entry, editor, onSeek }) => {
  const [isEditing, setIsEditing] = useState(false);
  const label = describeEntry(board, entry);
  return (
    <li
      aria-label={`${board.teamName} ${label}`}
      className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-800 bg-gray-950/60 px-2 py-1 text-xs text-gray-100"
    >
      <StudioButton
        className="font-mono"
        title="Show this moment"
        onClick={() => onSeek(entry.timeSec)}
      >
        {formatVideoTime(entry.timeSec)}
      </StudioButton>
      <StudioBadge tone={board.capColor === "blue" ? "info" : "neutral"}>
        {board.teamName}
      </StudioBadge>
      <span className="flex-1 font-bold">{label}</span>
      {isEditing ? (
        <EntryTimeEditor
          board={board}
          entry={entry}
          editor={editor}
          onClose={() => setIsEditing(false)}
        />
      ) : (
        <>
          <StudioButton onClick={() => setIsEditing(true)}>
            Edit Time
          </StudioButton>
          <StudioButton
            variant="danger"
            onClick={() => editor.removeEntry(board, entry)}
          >
            Delete
          </StudioButton>
        </>
      )}
    </li>
  );
};

export interface SubstitutionLogPanelProps {
  periodNumber: number;
  boards: readonly TeamBoard[];
  editor: SubstitutionEditor;
  onSeek: (timeSec: number) => void;
}

/** Substitutions of the period that the video shows, in time order. */
export const SubstitutionLogPanel: React.FC<SubstitutionLogPanelProps> = ({
  periodNumber,
  boards,
  editor,
  onSeek,
}) => {
  const lines = boards
    .flatMap((board) =>
      getSubstitutionLog(board.scope).map((entry) => ({ board, entry })),
    )
    .toSorted((a, b) => a.entry.timeSec - b.entry.timeSec);
  const { undoLabel } = editor;
  return (
    <StudioPanel
      title={`Substitutions of Period ${periodNumber}`}
      actions={
        <StudioButton
          disabled={undoLabel === null}
          title={undoLabel ?? undefined}
          onClick={editor.undo}
        >
          Undo Last Change
        </StudioButton>
      }
    >
      {undoLabel && (
        <p className="text-[11px] text-gray-400">{`Last change: ${undoLabel}`}</p>
      )}
      {lines.length === 0 ? (
        <p className="text-xs text-gray-400">
          No substitutions in this period yet.
        </p>
      ) : (
        <ol className="max-h-80 space-y-1 overflow-y-auto">
          {lines.map(({ board, entry }) => (
            <LogEntry
              key={entry.id}
              board={board}
              entry={entry}
              editor={editor}
              onSeek={onSeek}
            />
          ))}
        </ol>
      )}
    </StudioPanel>
  );
};

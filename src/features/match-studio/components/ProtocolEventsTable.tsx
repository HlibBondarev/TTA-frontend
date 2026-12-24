import React from "react";
import { formatPlayerName } from "../../tournaments/utils/tournamentHelpers";
import type {
  ParsedProtocolEvent,
  ProtocolActionCode,
  ProtocolEventCells,
  StudioLineupPlayer,
  StudioSnapshot,
} from "../types/studioEngineTypes";
import { indexPlayers } from "../utils/lineupUtils";
import { PROTOCOL_ACTIONS } from "../utils/protocolConstants";
import { parseCapNumber } from "../utils/protocolEditUtils";
import {
  FIELD_CLASS,
  HeaderCell,
  StudioBadge,
  StudioButton,
} from "./StudioControls";

const COLUMNS = [
  "Row",
  "Period",
  "Clock",
  "Caps",
  "Cap #",
  "Player",
  "Action",
  "Score W-B",
  "Review",
  "Edit",
];

type RowChange = Partial<ProtocolEventCells>;

const describePlayer = (
  event: ParsedProtocolEvent,
  player: StudioLineupPlayer | undefined,
): string => {
  if (event.isTeamEvent) return "Team";
  if (player) return formatPlayerName(player);
  return event.capNumber === null ? "–" : "⚠ Not in the lineup";
};

const formatIssueCode = (code: string): string =>
  code.toLowerCase().replaceAll("_", " ");

const isActionCode = (value: string): value is ProtocolActionCode =>
  PROTOCOL_ACTIONS.some(({ code }) => code === value);

interface PeriodCellProps {
  label: string;
  value: number;
  periodsCount: number;
  onChange: (periodNumber: number) => void;
}

/** Periods of the match, the shootout and whatever else was read on the sheet. */
const PeriodCell: React.FC<PeriodCellProps> = ({
  label,
  value,
  periodsCount,
  onChange,
}) => {
  const shootoutPeriod = periodsCount + 1;
  const periods = Array.from(
    { length: shootoutPeriod },
    (_, index) => index + 1,
  );
  if (!periods.includes(value)) periods.push(value);
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
      className={FIELD_CLASS}
    >
      {periods.map((period) => (
        <option key={period} value={period}>
          {period === shootoutPeriod ? `${period} (shootout)` : period}
        </option>
      ))}
    </select>
  );
};

interface ProtocolEventRowProps {
  event: ParsedProtocolEvent;
  player: StudioLineupPlayer | undefined;
  periodsCount: number;
  isHighlighted: boolean;
  onChange: (changes: RowChange) => void;
  onInsertBelow: () => void;
  onDelete: () => void;
}

const ProtocolEventRow: React.FC<ProtocolEventRowProps> = ({
  event,
  player,
  periodsCount,
  isHighlighted,
  onChange,
  onInsertBelow,
  onDelete,
}) => {
  const { rowIndex, suggestedActionCode } = event;
  const row = `of row ${rowIndex}`;
  const reviewTone = event.needsReview ? "bg-red-950/20" : "";
  return (
    <tr
      data-row-index={rowIndex}
      className={`border-t border-gray-800 text-xs text-gray-200 ${isHighlighted ? "bg-amber-900/50" : reviewTone}`}
    >
      <th scope="row" className="px-2 py-1 text-left">
        {rowIndex}
      </th>
      <td className="px-1 py-1">
        <PeriodCell
          label={`Period ${row}`}
          value={event.periodNumber}
          periodsCount={periodsCount}
          onChange={(periodNumber) => onChange({ periodNumber })}
        />
      </td>
      <td className="w-20 px-1 py-1">
        <input
          type="text"
          aria-label={`Clock ${row}`}
          placeholder="MM:SS"
          value={event.clock ?? ""}
          onChange={({ target }) => onChange({ clock: target.value || null })}
          className={FIELD_CLASS}
        />
      </td>
      <td className="px-1 py-1">
        <select
          aria-label={`Cap color ${row}`}
          value={event.capColor ?? ""}
          onChange={({ target: { value } }) =>
            onChange({
              capColor: value === "white" || value === "blue" ? value : null,
            })
          }
          className={FIELD_CLASS}
        >
          <option value="">–</option>
          <option value="white">White</option>
          <option value="blue">Blue</option>
        </select>
      </td>
      <td className="w-16 px-1 py-1">
        <input
          type="text"
          inputMode="numeric"
          aria-label={`Cap number ${row}`}
          value={event.capNumber ?? ""}
          disabled={event.isTeamEvent}
          onChange={({ target }) =>
            onChange({ capNumber: parseCapNumber(target.value) })
          }
          className={FIELD_CLASS}
        />
      </td>
      <td className="px-2 py-1">{describePlayer(event, player)}</td>
      <td className="px-1 py-1">
        <select
          aria-label={`Action ${row}`}
          value={event.actionCode}
          onChange={({ target: { value } }) => {
            if (isActionCode(value)) onChange({ actionCode: value });
          }}
          className={FIELD_CLASS}
        >
          {PROTOCOL_ACTIONS.map(({ code, label }) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>
      </td>
      <td className="w-20 px-1 py-1">
        <input
          type="text"
          aria-label={`Running score ${row}`}
          placeholder="W-B"
          value={event.runningScore ?? ""}
          onChange={({ target }) =>
            onChange({ runningScore: target.value || null })
          }
          className={FIELD_CLASS}
        />
      </td>
      <td className="space-x-1 px-2 py-1">
        {event.issueCodes.map((code) => (
          <StudioBadge key={code} tone="warning">
            {formatIssueCode(code)}
          </StudioBadge>
        ))}
        {suggestedActionCode && (
          <StudioButton
            variant="primary"
            aria-label={`Apply ${suggestedActionCode} to row ${rowIndex}`}
            onClick={() => onChange({ actionCode: suggestedActionCode })}
          >
            {`Apply ${suggestedActionCode}`}
          </StudioButton>
        )}
      </td>
      <td className="whitespace-nowrap px-1 py-1">
        <StudioButton
          aria-label={`Insert a row below row ${rowIndex}`}
          onClick={onInsertBelow}
        >
          + Row
        </StudioButton>{" "}
        <StudioButton
          variant="danger"
          aria-label={`Delete row ${rowIndex}`}
          onClick={onDelete}
        >
          ✕
        </StudioButton>
      </td>
    </tr>
  );
};

export interface ProtocolEventsTableProps {
  events: readonly ParsedProtocolEvent[];
  snapshot: StudioSnapshot;
  highlightedRows: ReadonlySet<number>;
  /** Disables every control of the table, e.g. while a new scan is about to replace it. */
  isLocked: boolean;
  onChangeRow: (rowIndex: number, changes: RowChange) => void;
  onInsertRow: (position: number) => void;
  onDeleteRow: (rowIndex: number) => void;
}

/** Editable chronological table of the protocol; the row numbers are those of the messages. */
export const ProtocolEventsTable: React.FC<ProtocolEventsTableProps> = ({
  events,
  snapshot,
  highlightedRows,
  isLocked,
  onChangeRow,
  onInsertRow,
  onDeleteRow,
}) => {
  const players = indexPlayers(snapshot);
  return (
    <fieldset disabled={isLocked} className="min-w-0 space-y-2">
      <legend className="sr-only">Protocol corrections</legend>
      <div className="max-h-[70vh] overflow-auto rounded-xl border border-gray-800">
        <table className="w-full border-collapse">
          <caption className="sr-only">Chronological protocol table</caption>
          <thead className="sticky top-0 z-10 bg-gray-900">
            <tr>
              {COLUMNS.map((column) => (
                <HeaderCell key={column}>{column}</HeaderCell>
              ))}
            </tr>
          </thead>
          <tbody>
            {events.map((event) => (
              <ProtocolEventRow
                key={event.rowIndex}
                event={event}
                player={players.get(event.matchLineupId ?? "")}
                periodsCount={snapshot.sportConfiguration.periodsCount}
                isHighlighted={highlightedRows.has(event.rowIndex)}
                onChange={(changes) => onChangeRow(event.rowIndex, changes)}
                onInsertBelow={() => onInsertRow(event.rowIndex + 1)}
                onDelete={() => onDeleteRow(event.rowIndex)}
              />
            ))}
          </tbody>
        </table>
      </div>
      <StudioButton onClick={() => onInsertRow(events.length)}>
        Add Row
      </StudioButton>
    </fieldset>
  );
};

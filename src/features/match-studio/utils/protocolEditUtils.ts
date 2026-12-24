import type {
  ProtocolEventCells,
  ProtocolParseResponse,
  StudioSnapshot,
} from "../types/studioEngineTypes";
import { revalidateProtocol } from "./protocolChecksumUtils";
import { ACTION_UNKNOWN } from "./protocolConstants";

const MAX_CAP_DIGITS = 3;

/** Reads a cap number; anything without a digit above zero means "no cap number". */
export const parseCapNumber = (text: string): number | null => {
  const digits = text.replaceAll(/\D/g, "").slice(0, MAX_CAP_DIGITS);
  return Number(digits) || null;
};

/** Changes cells of one row and re-validates the whole protocol. */
export const updateProtocolRow = (
  protocol: ProtocolParseResponse,
  snapshot: StudioSnapshot,
  rowIndex: number,
  changes: Partial<ProtocolEventCells>,
): ProtocolParseResponse =>
  revalidateProtocol(
    protocol,
    protocol.events.map((event) =>
      event.rowIndex === rowIndex ? { ...event, ...changes } : event,
    ),
    snapshot,
  );

export const deleteProtocolRow = (
  protocol: ProtocolParseResponse,
  snapshot: StudioSnapshot,
  rowIndex: number,
): ProtocolParseResponse =>
  revalidateProtocol(
    protocol,
    protocol.events.filter((event) => event.rowIndex !== rowIndex),
    snapshot,
  );

/**
 * Inserts a blank row at a position. It starts in the period of the row above, because a missed
 * row belongs between its neighbours; the other cells are left for the user to fill in.
 */
export const insertProtocolRow = (
  protocol: ProtocolParseResponse,
  snapshot: StudioSnapshot,
  position: number,
): ProtocolParseResponse => {
  const blankRow: ProtocolEventCells = {
    periodNumber: protocol.events[position - 1]?.periodNumber ?? 1,
    clock: null,
    actionCode: ACTION_UNKNOWN,
    capNumber: null,
    capColor: null,
    runningScore: null,
  };
  const rows: ProtocolEventCells[] = [...protocol.events];
  rows.splice(position, 0, blankRow);
  return revalidateProtocol(protocol, rows, snapshot);
};

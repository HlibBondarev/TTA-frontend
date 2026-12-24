import { describe, expect, it } from "vitest";
import {
  deleteProtocolRow,
  insertProtocolRow,
  parseCapNumber,
  updateProtocolRow,
} from "../utils/protocolEditUtils";
import {
  createProtocol,
  createSnapshot,
  getLineupId,
  getRow,
} from "./fixtures/studioFixtures";

const snapshot = createSnapshot();

describe("parseCapNumber", () => {
  it.each([
    ["7", 7],
    [" 13 ", 13],
    ["#4", 4],
    ["12345", 123],
    ["0", null],
    ["", null],
    ["abc", null],
  ])("reads %j as %s", (text, expected) => {
    expect(parseCapNumber(text)).toBe(expected);
  });
});

describe("updateProtocolRow", () => {
  it("recomputes the derived fields of the row at once", () => {
    const protocol = updateProtocolRow(createProtocol(), snapshot, 5, {
      clock: "4:00",
      capColor: "blue",
      capNumber: 4,
      actionCode: "ЧК",
    });

    expect(getRow(protocol, 5)).toMatchObject({
      clockSeconds: 240,
      normalizedMatchTimeSec: 240,
      isDisqualification: true,
      teamSide: "guest",
      matchLineupId: getLineupId("guest", 4),
      mappedEventDefinitionId: "6f2e8f1a-7b3c-4d5e-8f9a-0b1c2d3e4f80",
    });
  });

  it("updates the report in both directions", () => {
    const broken = updateProtocolRow(createProtocol(), snapshot, 0, {
      runningScore: "0-1",
    });
    expect(broken.validation.errorCount).toBe(1);

    const corrected = updateProtocolRow(broken, snapshot, 0, {
      runningScore: "1-0",
    });

    expect(corrected).toEqual(createProtocol());
  });
});

describe("insertProtocolRow", () => {
  it("adds a blank row in the period of the row above", () => {
    const protocol = insertProtocolRow(createProtocol(), snapshot, 5);

    expect(protocol.events).toHaveLength(9);
    expect(getRow(protocol, 5)).toMatchObject({
      rowIndex: 5,
      periodNumber: 2,
      clock: null,
      actionCode: "UNKNOWN",
      capNumber: null,
      capColor: null,
      runningScore: null,
      needsReview: true,
    });
    expect(getRow(protocol, 6).actionCode).toBe("ЖК");
  });

  it("starts an empty table in period 1", () => {
    const protocol = insertProtocolRow(
      createProtocol({ events: [] }),
      snapshot,
      0,
    );

    expect(protocol.events).toHaveLength(1);
    expect(getRow(protocol, 0).periodNumber).toBe(1);
  });
});

describe("deleteProtocolRow", () => {
  it("removes the row and renumbers the ones below", () => {
    const protocol = deleteProtocolRow(createProtocol(), snapshot, 4);

    expect(protocol.events).toHaveLength(7);
    expect(getRow(protocol, 4)).toMatchObject({ rowIndex: 4, actionCode: "ЖК" });
    expect(protocol.validation.issues.map(({ code }) => code)).toEqual([
      "TIMEOUT_COUNT_MISMATCH",
    ]);
  });
});

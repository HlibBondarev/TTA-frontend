import { describe, it, expect } from "vitest";
import type { PlayerPresence, TimeAnchor } from "../../db/ttaDatabase";
import {
  calculatePeriodState,
  resolveCompletedPeriods,
  PERIOD_END_ANCHOR_TYPE,
  PERIOD_START_ANCHOR_TYPE,
  STOPPAGE_END_ANCHOR_TYPE,
  STOPPAGE_START_ANCHOR_TYPE,
} from "../../utils/periodStateUtils";

const anchor = (
  periodNumber: number,
  type: number,
  sequenceNumber: number,
  timestamp = `2026-10-05T10:0${sequenceNumber}:00.000Z`,
): TimeAnchor => ({
  id: `a-${periodNumber}-${sequenceNumber}`,
  matchId: "m-1",
  teamId: "t-1",
  periodNumber,
  type,
  timestamp,
  sequenceNumber,
  isSynced: 0,
});

const presence = (
  periodNumber: number,
  timeOut: string | null,
): PlayerPresence => ({
  id: `p-${periodNumber}-${timeOut ?? "open"}`,
  matchLineupId: "l-1",
  periodNumber,
  timeIn: "2026-10-05T10:00:00.000Z",
  timeOut,
  sequenceNumber: 1,
  isSynced: 0,
});

describe("calculatePeriodState", () => {
  it("returns an idle state without anchors", () => {
    expect(calculatePeriodState([])).toEqual({
      isPeriodActive: false,
      isInsideStoppage: false,
      isPeriodEnded: false,
      stoppageStartedAt: null,
    });
  });

  it("tracks an active stoppage and its start timestamp", () => {
    const stoppageStart = anchor(1, STOPPAGE_START_ANCHOR_TYPE, 2);

    expect(
      calculatePeriodState([
        stoppageStart,
        anchor(1, PERIOD_START_ANCHOR_TYPE, 1),
      ]),
    ).toEqual({
      isPeriodActive: true,
      isInsideStoppage: true,
      isPeriodEnded: false,
      stoppageStartedAt: stoppageStart.timestamp,
    });
  });

  it("clears the stoppage on StoppageEnd and ends the period on PeriodEnd", () => {
    const anchors = [
      anchor(1, PERIOD_START_ANCHOR_TYPE, 1),
      anchor(1, STOPPAGE_START_ANCHOR_TYPE, 2),
      anchor(1, STOPPAGE_END_ANCHOR_TYPE, 3),
    ];
    expect(calculatePeriodState(anchors).isInsideStoppage).toBe(false);

    expect(
      calculatePeriodState([...anchors, anchor(1, PERIOD_END_ANCHOR_TYPE, 4)]),
    ).toEqual({
      isPeriodActive: false,
      isInsideStoppage: false,
      isPeriodEnded: true,
      stoppageStartedAt: null,
    });
  });

  it("orders anchors with equal sequence numbers by timestamp", () => {
    expect(
      calculatePeriodState([
        anchor(1, PERIOD_END_ANCHOR_TYPE, 1, "2026-10-05T10:15:00.000Z"),
        anchor(1, PERIOD_START_ANCHOR_TYPE, 1, "2026-10-05T10:00:00.000Z"),
      ]).isPeriodEnded,
    ).toBe(true);
  });

  it("ignores stoppage anchors outside an active period and unknown types", () => {
    expect(
      calculatePeriodState([
        anchor(1, STOPPAGE_START_ANCHOR_TYPE, 1),
        anchor(1, 99, 2),
      ]),
    ).toEqual({
      isPeriodActive: false,
      isInsideStoppage: false,
      isPeriodEnded: false,
      stoppageStartedAt: null,
    });
  });
});

describe("resolveCompletedPeriods", () => {
  it("returns every ended period whose presences are all closed", () => {
    const anchors = [
      anchor(1, PERIOD_START_ANCHOR_TYPE, 1),
      anchor(1, PERIOD_END_ANCHOR_TYPE, 2),
      anchor(2, PERIOD_START_ANCHOR_TYPE, 3),
      anchor(2, PERIOD_END_ANCHOR_TYPE, 4),
      anchor(3, PERIOD_START_ANCHOR_TYPE, 5),
    ];
    const presences = [
      presence(1, "2026-10-05T10:02:00.000Z"),
      presence(2, "2026-10-05T10:04:00.000Z"),
      presence(3, null),
    ];

    expect([...resolveCompletedPeriods(anchors, presences)]).toEqual([1, 2]);
  });

  it("excludes an ended period that still has an open presence", () => {
    const anchors = [
      anchor(1, PERIOD_START_ANCHOR_TYPE, 1),
      anchor(1, PERIOD_END_ANCHOR_TYPE, 2),
    ];

    expect(resolveCompletedPeriods(anchors, [presence(1, null)]).size).toBe(0);
  });

  it("excludes a period whose end was undone by a later PeriodStart", () => {
    const anchors = [
      anchor(1, PERIOD_START_ANCHOR_TYPE, 1),
      anchor(1, PERIOD_END_ANCHOR_TYPE, 2),
      anchor(1, PERIOD_START_ANCHOR_TYPE, 3),
    ];

    expect(resolveCompletedPeriods(anchors, []).size).toBe(0);
  });

  it("treats an ended period without presences as completed", () => {
    const anchors = [
      anchor(4, PERIOD_START_ANCHOR_TYPE, 1),
      anchor(4, PERIOD_END_ANCHOR_TYPE, 2),
    ];

    expect([...resolveCompletedPeriods(anchors, [])]).toEqual([4]);
  });
});

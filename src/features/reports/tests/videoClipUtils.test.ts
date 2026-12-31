import { describe, expect, it } from "vitest";
import {
  describeClipStart,
  formatClipTime,
  toVideoClip,
} from "../utils/videoClipUtils";

describe("toVideoClip", () => {
  it("describes an event for the player of its clip", () => {
    expect(
      toVideoClip(
        {
          eventName: "Goal",
          isPositive: true,
          periodNumber: 2,
          normalizedMatchTime: "00:03:15.4000000",
          videoTimeSec: 612.4,
        },
        { number: 7, name: " Sam Forward " },
      ),
    ).toEqual({
      eventName: "Goal",
      isPositive: true,
      playerLabel: "#7 Sam Forward",
      periodNumber: 2,
      matchTime: "03:15",
      videoTimeSec: 612.4,
    });
  });

  it("does without everything but the time", () => {
    expect(toVideoClip({ videoTimeSec: 0 }, {})).toEqual({
      eventName: "Event",
      isPositive: false,
      playerLabel: null,
      periodNumber: null,
      matchTime: null,
      videoTimeSec: 0,
    });
  });

  it.each([null, undefined, -1, Number.NaN])(
    "has no clip for the time %s",
    (videoTimeSec) => {
      expect(toVideoClip({ eventName: "Goal", videoTimeSec }, {})).toBeNull();
    },
  );
});

describe("clip times", () => {
  it("are shown without fractions, and with hours only when needed", () => {
    expect(formatClipTime(0)).toBe("00:00");
    expect(formatClipTime(121.9)).toBe("02:01");
    expect(formatClipTime(3723)).toBe("1:02:03");
    expect(formatClipTime(-3)).toBe("00:00");
  });

  it("say how long before the event the clip starts", () => {
    expect(describeClipStart(123.5)).toBe("Starts at 02:01 · 2s before event");
    expect(describeClipStart(1)).toBe("Starts at 00:00 · 1s before event");
    expect(describeClipStart(0)).toBe("Starts at 00:00 · at the event");
  });
});

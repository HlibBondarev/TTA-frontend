import { describe, expect, it } from "vitest";
import type { StudioJobStatus } from "../types/studioEngineTypes";
import {
  formatDuration,
  formatGeminiUsage,
  formatProbe,
  formatStage,
  isJobActive,
} from "../utils/studioFormatUtils";
import { createProbe, createProtocol } from "./fixtures/studioFixtures";

describe("isJobActive", () => {
  it.each<[StudioJobStatus, boolean]>([
    ["not_started", false],
    ["queued", true],
    ["processing", true],
    ["completed", false],
    ["failed", false],
    ["cancelled", false],
  ])("tells for %s: %s", (status, expected) => {
    expect(isJobActive({ status })).toBe(expected);
  });
});

describe("formatDuration", () => {
  it.each([
    [0, "0:00"],
    [59.6, "1:00"],
    [545, "9:05"],
    [3723, "1:02:03"],
  ])("formats %d seconds as %s", (seconds, expected) => {
    expect(formatDuration(seconds)).toBe(expected);
  });
});

describe("formatProbe", () => {
  it("summarizes a measured video", () => {
    expect(formatProbe(createProbe())).toBe(
      "3840×2160 · 59.94 fps · 9:05 · hevc · audio",
    );
    expect(formatProbe(createProbe({ fps: 30, hasAudio: false }))).toBe(
      "3840×2160 · 30 fps · 9:05 · hevc · no audio",
    );
  });
});

describe("formatStage", () => {
  it("makes a stage name readable", () => {
    expect(formatStage("loading_models")).toBe("Loading models");
  });
});

describe("formatGeminiUsage", () => {
  const { geminiUsage } = createProtocol();

  it("shows the model, the tokens and the estimated cost", () => {
    expect(formatGeminiUsage(geminiUsage)).toBe(
      "gemini-test · 12,345 tokens · about $0.0123",
    );
  });

  it("does not invent values that the engine did not report", () => {
    const usage = { ...geminiUsage.usage, totalTokens: null };

    expect(
      formatGeminiUsage({ model: null, usage, estimatedCost: null }),
    ).toBe("Gemini · unknown tokens · cost not available");
  });
});

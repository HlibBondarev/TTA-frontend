import { describe, expect, it } from "vitest";
import { checkStudioEngine } from "../services/studioEngineCheck";
import { StudioEngineError } from "../services/studioEngineError";
import { createEngineClientMock, createHealth } from "./fixtures/studioFixtures";

const { signal } = new AbortController();

describe("checkStudioEngine", () => {
  it("confirms the engine and the key", async () => {
    const client = createEngineClientMock();

    await expect(
      checkStudioEngine(client, { hasApiKey: true, signal }),
    ).resolves.toEqual({
      reachability: "connected",
      message: "Connected to engine 0.1.0.",
    });
    expect(client.listProjects).toHaveBeenCalledWith({ signal });
  });

  it("warns when the engine cannot use Gemini", async () => {
    const client = createEngineClientMock();
    client.getHealth.mockResolvedValue(
      createHealth({ geminiConfigured: false }),
    );

    const { message } = await checkStudioEngine(client, {
      hasApiKey: true,
      signal,
    });

    expect(message).toContain("GEMINI_API_KEY is not configured");
  });

  it("reports an engine that does not answer", async () => {
    const client = createEngineClientMock();
    client.getHealth.mockRejectedValue(
      new StudioEngineError("Cannot reach the engine.", "network"),
    );

    await expect(
      checkStudioEngine(client, { hasApiKey: true, signal }),
    ).resolves.toEqual({
      reachability: "disconnected",
      message: "Cannot reach the engine.",
    });
    expect(client.listProjects).not.toHaveBeenCalled();
  });

  it("asks for a key without sending a request that must fail", async () => {
    const client = createEngineClientMock();

    await expect(
      checkStudioEngine(client, { hasApiKey: false, signal }),
    ).resolves.toEqual({
      reachability: "auth_error",
      message:
        "The local engine is running. Enter its API key in Local Engine Settings.",
    });
    expect(client.listProjects).not.toHaveBeenCalled();
  });

  it("does not check a key again that is known to work", async () => {
    const client = createEngineClientMock();

    const { reachability } = await checkStudioEngine(client, {
      hasApiKey: true,
      isKeyAccepted: true,
      signal,
    });

    expect(reachability).toBe("connected");
    expect(client.listProjects).not.toHaveBeenCalled();
  });

  it.each([
    [new StudioEngineError("Wrong key.", "auth", 401), "auth_error", "Wrong key."],
    [
      new StudioEngineError("No answer.", "timeout"),
      "disconnected",
      "No answer.",
    ],
    [
      new StudioEngineError("Not found.", "not_found", 404),
      "disconnected",
      "Not found.",
    ],
    [
      new StudioEngineError("Unavailable.", "unavailable", 503),
      "disconnected",
      "Unavailable.",
    ],
    [
      new StudioEngineError("Broken.", "server", 500),
      "disconnected",
      "Broken.",
    ],
    ["unexpected", "disconnected", "The connection check failed."],
  ])("reports a refused request: %s", async (error, reachability, message) => {
    const client = createEngineClientMock();
    client.listProjects.mockRejectedValue(error);

    await expect(
      checkStudioEngine(client, { hasApiKey: true, signal }),
    ).resolves.toEqual({ reachability, message });
  });
});

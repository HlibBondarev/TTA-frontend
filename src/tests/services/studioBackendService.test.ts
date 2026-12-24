import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../api/client";
import {
  studioBackendService,
  type PublishMatchStudioRequest,
} from "../../services/studioBackendService";

vi.mock("../../api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn() },
}));

const { signal } = new AbortController();

describe("studioBackendService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("loads the studio snapshot of a match", async () => {
    const snapshot = { homeLineup: [], guestLineup: [] };
    vi.mocked(apiClient.get).mockResolvedValue(snapshot);

    await expect(
      studioBackendService.getStudioSnapshot("match-1", signal),
    ).resolves.toBe(snapshot);

    expect(apiClient.get).toHaveBeenCalledExactlyOnceWith(
      "/Matches/match-1/studio-snapshot",
      { signal },
    );
  });

  it("publishes the reviewed data of a match", async () => {
    const request: PublishMatchStudioRequest = {
      reviewVideoUrl: "https://video.example/match-1",
    };
    const response = { matchId: "match-1" };
    vi.mocked(apiClient.post).mockResolvedValue(response);

    await expect(
      studioBackendService.publishMatchStudio("match-1", request, signal),
    ).resolves.toBe(response);

    expect(apiClient.post).toHaveBeenCalledExactlyOnceWith(
      "/Matches/match-1/studio-publish",
      request,
      { signal },
    );
  });

  it("escapes the match id", async () => {
    await studioBackendService.getStudioSnapshot("a/b");

    expect(apiClient.get).toHaveBeenCalledWith(
      "/Matches/a%2Fb/studio-snapshot",
      { signal: undefined },
    );
  });

  it("passes failures on to the caller", async () => {
    vi.mocked(apiClient.get).mockRejectedValue(new Error("Forbidden"));

    await expect(
      studioBackendService.getStudioSnapshot("match-1"),
    ).rejects.toThrow("Forbidden");
  });
});

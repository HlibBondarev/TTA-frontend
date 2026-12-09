import { describe, it, expect, beforeEach, vi } from "vitest";
import { tournamentService } from "../../services/tournamentService";
import { apiClient } from "../../api/client";

vi.mock("../../api/client", () => ({
  apiClient: {
    get: vi.fn(),
  },
}));

describe("Tournament Service (tournamentService)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiClient.get).mockResolvedValue([]);
  });

  describe("getTournaments", () => {
    it("should request non-JIT tournaments by default without a sport filter", async () => {
      const tournaments = [{ id: "t-1", name: "Super League" }];
      vi.mocked(apiClient.get).mockResolvedValueOnce(tournaments);

      const result = await tournamentService.getTournaments();

      expect(apiClient.get).toHaveBeenCalledWith(
        "/Tournaments?includeJit=false",
      );
      expect(result).toEqual(tournaments);
    });

    it("should append an encoded sportId filter when provided", async () => {
      await tournamentService.getTournaments(" sport/1 ", false);

      expect(apiClient.get).toHaveBeenCalledWith(
        "/Tournaments?includeJit=false&sportId=sport%2F1",
      );
    });

    it("should ignore a blank sportId and honor includeJit=true", async () => {
      await tournamentService.getTournaments("   ", true);

      expect(apiClient.get).toHaveBeenCalledWith(
        "/Tournaments?includeJit=true",
      );
    });
  });

  it("should fetch tournament teams with an encoded tournament id", async () => {
    await tournamentService.getTournamentTeams("t/1");

    expect(apiClient.get).toHaveBeenCalledWith("/Tournaments/t%2F1/teams");
  });

  it("should fetch tournament matches with an encoded tournament id", async () => {
    await tournamentService.getTournamentMatches("t 1");

    expect(apiClient.get).toHaveBeenCalledWith("/Tournaments/t%201/matches");
  });

  it("should fetch a team roster with encoded tournament and team ids", async () => {
    await tournamentService.getTeamRoster("t/1", "team?a");

    expect(apiClient.get).toHaveBeenCalledWith(
      "/tournaments/t%2F1/rosters/team%3Fa",
    );
  });

  it("should fetch a match lineup with encoded match and team ids", async () => {
    await tournamentService.getMatchLineup("m#1", "team/b");

    expect(apiClient.get).toHaveBeenCalledWith(
      "/Matches/m%231/teams/team%2Fb/lineup",
    );
  });

  it("should normalize empty or non-array payloads to an empty list", async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({});

    await expect(
      tournamentService.getTournamentMatches("t-1"),
    ).resolves.toEqual([]);
  });

  it("should propagate API errors to the caller", async () => {
    vi.mocked(apiClient.get).mockRejectedValueOnce(new Error("Network down"));

    await expect(tournamentService.getTournamentTeams("t-1")).rejects.toThrow(
      "Network down",
    );
  });
});

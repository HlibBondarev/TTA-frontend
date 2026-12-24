import { apiClient } from "../api/client";
import type { components } from "../api/types";

export type MatchStudioSnapshotResponse =
  components["schemas"]["MatchStudioSnapshotResponse"];
export type PublishMatchStudioRequest =
  components["schemas"]["PublishMatchStudioRequest"];
export type PublishMatchStudioResponse =
  components["schemas"]["PublishMatchStudioResponse"];

const getMatchPath = (matchId: string): string =>
  `/Matches/${encodeURIComponent(matchId)}`;

/**
 * Match Studio endpoints of the .NET backend. Both require a global administrator; the API client
 * authenticates them with the user's token, never with the key of the local engine.
 */
export const studioBackendService = {
  /**
   * Retrieves the immutable dual-team snapshot that a studio project is created from.
   *
   * @param matchId - The unique identifier of the match.
   * @param signal - Optional abort signal used to cancel the request.
   */
  async getStudioSnapshot(
    matchId: string,
    signal?: AbortSignal,
  ): Promise<MatchStudioSnapshotResponse> {
    return await apiClient.get<MatchStudioSnapshotResponse>(
      `${getMatchPath(matchId)}/studio-snapshot`,
      { signal },
    );
  },

  /**
   * Publishes the reviewed events, anchors and presences of a match.
   *
   * @param matchId - The unique identifier of the match.
   * @param request - The reviewed studio data to store.
   * @param signal - Optional abort signal used to cancel the request.
   */
  async publishMatchStudio(
    matchId: string,
    request: PublishMatchStudioRequest,
    signal?: AbortSignal,
  ): Promise<PublishMatchStudioResponse> {
    return await apiClient.post<PublishMatchStudioResponse>(
      `${getMatchPath(matchId)}/studio-publish`,
      request,
      { signal },
    );
  },
};

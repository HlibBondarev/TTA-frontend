import { apiClient } from "../api/client";
import type { components } from "../api/types";

export type CurrentUserResponse = components["schemas"]["CurrentUserResponse"];

/**
 * Service exposing the authenticated user's profile and global role flags.
 */
export const userService = {
  /**
   * Retrieves the currently authenticated user, including the global administrator flag.
   *
   * @param signal - Optional abort signal used to cancel the request.
   */
  async getCurrentUser(signal?: AbortSignal): Promise<CurrentUserResponse> {
    return await apiClient.get<CurrentUserResponse>("/users/me", { signal });
  },
};

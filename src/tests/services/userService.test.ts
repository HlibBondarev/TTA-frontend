import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  userService,
  type CurrentUserResponse,
} from "../../services/userService";
import { apiClient } from "../../api/client";

vi.mock("../../api/client", () => ({
  apiClient: {
    get: vi.fn(),
  },
}));

const currentUser: CurrentUserResponse = {
  id: "auth0|admin",
  email: "admin@tta.com",
  displayName: "Global Admin",
  isGlobalAdmin: true,
};

describe("User Service (userService)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("getCurrentUser", () => {
    it("should request GET /users/me and return the current user", async () => {
      vi.mocked(apiClient.get).mockResolvedValueOnce(currentUser);

      const result = await userService.getCurrentUser();

      expect(apiClient.get).toHaveBeenCalledTimes(1);
      expect(apiClient.get).toHaveBeenCalledWith("/users/me", {
        signal: undefined,
      });
      expect(result).toEqual(currentUser);
    });

    it("should forward the provided abort signal", async () => {
      vi.mocked(apiClient.get).mockResolvedValueOnce(currentUser);
      const controller = new AbortController();

      await userService.getCurrentUser(controller.signal);

      expect(apiClient.get).toHaveBeenCalledWith("/users/me", {
        signal: controller.signal,
      });
    });

    it("should propagate API errors to the caller", async () => {
      vi.mocked(apiClient.get).mockRejectedValueOnce(new Error("Unauthorized"));

      await expect(userService.getCurrentUser()).rejects.toThrow(
        "Unauthorized",
      );
    });
  });
});

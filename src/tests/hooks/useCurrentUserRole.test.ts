import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCurrentUserRole } from "../../hooks/useCurrentUserRole";
import { userService } from "../../services/userService";

vi.mock("../../services/userService", () => ({
  userService: { getCurrentUser: vi.fn() },
}));

const getCurrentUser = vi.mocked(userService.getCurrentUser);
type CurrentUser = Awaited<ReturnType<typeof userService.getCurrentUser>>;

const ADMIN: CurrentUser = { isGlobalAdmin: true };

const renderRole = (userSub?: string) =>
  renderHook((props) => useCurrentUserRole(props.userSub), {
    initialProps: { userSub },
  });

/** Keeps every role request open; the result answers them in order. */
const holdRequests = () => {
  const answers: ((user: CurrentUser) => void)[] = [];
  getCurrentUser.mockImplementation(
    () => new Promise((resolve) => answers.push(resolve)),
  );
  return (index: number, user: CurrentUser) =>
    act(async () => answers[index](user));
};

describe("useCurrentUserRole", () => {
  beforeEach(() => {
    getCurrentUser.mockReset().mockResolvedValue(ADMIN);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("grants the role only after the backend has confirmed it", async () => {
    const { result } = renderRole("auth0|admin");

    expect(result.current).toBe(false);
    await waitFor(() => expect(result.current).toBe(true));
  });

  it("asks nothing without a signed-in user", () => {
    const { result } = renderRole();

    expect(result.current).toBe(false);
    expect(getCurrentUser).not.toHaveBeenCalled();
  });

  it.each<CurrentUser>([{ isGlobalAdmin: false }, {}])(
    "stays closed for the answer %o",
    async (user) => {
      getCurrentUser.mockResolvedValue(user);
      const { result } = renderRole("auth0|coach");

      await act(async () => {});

      expect(getCurrentUser).toHaveBeenCalledTimes(1);
      expect(result.current).toBe(false);
    },
  );

  it("stays closed when the lookup fails", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    getCurrentUser.mockRejectedValue(new Error("Network down"));
    const { result } = renderRole("auth0|admin");

    await waitFor(() => expect(warnSpy).toHaveBeenCalledTimes(1));

    expect(result.current).toBe(false);
  });

  it("aborts the lookup on unmount without a warning", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    getCurrentUser.mockImplementation(
      (signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new Error("Aborted")));
        }),
    );
    const { unmount } = renderRole("auth0|admin");

    unmount();
    await act(async () => {});

    expect(getCurrentUser.mock.calls[0][0]?.aborted).toBe(true);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("closes at once when the account changes", async () => {
    const answer = holdRequests();
    const { result, rerender } = renderRole("auth0|admin");
    await answer(0, ADMIN);
    expect(result.current).toBe(true);

    rerender({ userSub: "auth0|coach" });

    expect(result.current).toBe(false);
    await answer(1, { isGlobalAdmin: false });
    expect(result.current).toBe(false);
  });

  it("never lends the role to the next account, not even for one render", async () => {
    const answer = holdRequests();
    const onRender = vi.fn();
    const { rerender } = renderHook(
      ({ userSub }) => onRender(userSub, useCurrentUserRole(userSub)),
      { initialProps: { userSub: "auth0|admin" } },
    );
    await answer(0, ADMIN);
    expect(onRender).toHaveBeenLastCalledWith("auth0|admin", true);

    rerender({ userSub: "auth0|coach" });

    expect(onRender).toHaveBeenLastCalledWith("auth0|coach", false);
    expect(onRender).not.toHaveBeenCalledWith("auth0|coach", true);
  });

  it("ignores a late answer for the previous account", async () => {
    const answer = holdRequests();
    const { result, rerender } = renderRole("auth0|admin");

    rerender({ userSub: "auth0|coach" });
    await answer(0, ADMIN);

    expect(result.current).toBe(false);
  });

  it("asks again when the first account returns", async () => {
    const answer = holdRequests();
    const { result, rerender } = renderRole("auth0|admin");
    await answer(0, ADMIN);
    rerender({ userSub: "auth0|coach" });

    rerender({ userSub: "auth0|admin" });
    expect(result.current).toBe(false);
    await answer(2, ADMIN);

    expect(result.current).toBe(true);
  });
});

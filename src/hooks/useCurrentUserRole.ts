import { useEffect, useState } from "react";
import { userService } from "../services/userService";

interface CurrentUserRoleState {
  userSub: string;
  isGlobalAdmin: boolean;
}

/**
 * Resolves whether the authenticated user is a global administrator via `/users/me`.
 * The role is stored together with the user subject it was resolved for, so an account
 * switch immediately resets the flag to false and admin privileges never leak across
 * sessions. Failures fail closed: the flag stays false and nothing else is blocked.
 */
export function useCurrentUserRole(userSub?: string): boolean {
  const [role, setRole] = useState<CurrentUserRoleState | null>(null);

  useEffect(() => {
    if (!userSub) return;
    const controller = new AbortController();

    const resolveRole = async () => {
      let isGlobalAdmin = false;
      try {
        const currentUser = await userService.getCurrentUser(controller.signal);
        isGlobalAdmin = currentUser.isGlobalAdmin === true;
      } catch (err) {
        if (controller.signal.aborted) return;
        console.warn(
          "Failed to resolve the current user role; administrator features stay restricted:",
          err,
        );
      }
      if (!controller.signal.aborted) setRole({ userSub, isGlobalAdmin });
    };

    void resolveRole();

    return () => {
      controller.abort();
      // Forget the role once its subject ends, so an A -> B -> A switch stays fail-closed
      // until A's new lookup settles instead of reusing A's earlier result.
      setRole(null);
    };
  }, [userSub]);

  if (!userSub || role?.userSub !== userSub) return false;
  return role.isGlobalAdmin;
}

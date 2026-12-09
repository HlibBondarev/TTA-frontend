import { useCallback, useEffect, useRef, useState } from "react";
import { userMatchService } from "../../../services/userMatchService";
import {
  getTrackedTeamsForMatch,
  resolveErrorMessage,
  SHARE_FAILED_ERROR,
  type GroupedTrackedMatch,
} from "../utils/myMatchesHelpers";

/** Delay before the Share dialog closes itself after a successful share. */
export const SHARE_AUTO_CLOSE_DELAY_MS = 1500;

export interface ShareMatchDialogState {
  /** Match being shared; `null` while the dialog is closed. */
  target: GroupedTrackedMatch | null;
  selectedTeamId: string;
  email: string;
  isSharing: boolean;
  error: string | null;
  success: string | null;
  open: (match: GroupedTrackedMatch) => void;
  close: () => void;
  selectTeam: (teamId: string) => void;
  changeEmail: (email: string) => void;
  submit: () => Promise<void>;
}

/**
 * State of the Share dialog: shares the tracking link of the selected tracked
 * team (the first tracked team by default) with another user.
 */
export const useShareMatchDialog = (): ShareMatchDialogState => {
  const [target, setTarget] = useState<GroupedTrackedMatch | null>(null);
  const [selectedTeamId, setSelectedTeamId] = useState("");
  const [email, setEmail] = useState("");
  const [isSharing, setIsSharing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const autoCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);
  // Incremented on open, close and submit: a share completing for an older
  // request id is stale and must not touch the dialog state.
  const requestIdRef = useRef(0);

  const clearAutoCloseTimer = useCallback(() => {
    if (autoCloseTimerRef.current === null) return;
    clearTimeout(autoCloseTimerRef.current);
    autoCloseTimerRef.current = null;
  }, []);

  // Never let a pending auto-close fire or a share complete after unmount.
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      clearAutoCloseTimer();
    };
  }, [clearAutoCloseTimer]);

  const open = (match: GroupedTrackedMatch) => {
    requestIdRef.current += 1;
    clearAutoCloseTimer();
    setTarget(match);
    setSelectedTeamId(getTrackedTeamsForMatch(match)[0]?.teamId ?? "");
    setEmail("");
    setIsSharing(false);
    setError(null);
    setSuccess(null);
  };

  const close = () => {
    requestIdRef.current += 1;
    clearAutoCloseTimer();
    setTarget(null);
  };

  const scheduleAutoClose = () => {
    clearAutoCloseTimer();
    autoCloseTimerRef.current = setTimeout(() => {
      autoCloseTimerRef.current = null;
      setTarget(null);
    }, SHARE_AUTO_CLOSE_DELAY_MS);
  };

  const submit = async (): Promise<void> => {
    const trimmedEmail = email.trim();
    if (!target || !selectedTeamId || !trimmedEmail || isSharing) return;

    const requestId = ++requestIdRef.current;
    const isCurrentRequest = () =>
      isMountedRef.current && requestId === requestIdRef.current;

    setIsSharing(true);
    setError(null);
    setSuccess(null);

    try {
      await userMatchService.addUserToTrackedMatch(
        target.id,
        selectedTeamId,
        trimmedEmail,
      );
      if (!isCurrentRequest()) return;
      setSuccess(`Match successfully shared with ${trimmedEmail}`);
      setEmail("");
      scheduleAutoClose();
    } catch (err) {
      if (isCurrentRequest()) {
        setError(resolveErrorMessage(err, SHARE_FAILED_ERROR));
      }
    } finally {
      if (isCurrentRequest()) setIsSharing(false);
    }
  };

  return {
    target,
    selectedTeamId,
    email,
    isSharing,
    error,
    success,
    open,
    close,
    selectTeam: setSelectedTeamId,
    changeEmail: setEmail,
    submit,
  };
};

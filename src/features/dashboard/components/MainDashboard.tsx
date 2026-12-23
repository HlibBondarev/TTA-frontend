import React, {
  useEffect,
  useLayoutEffect,
  useState,
  useRef,
  useCallback,
} from "react";
import { useDispatch } from "react-redux";
import { useAuth0 } from "@auth0/auth0-react";
import { setCurrentView } from "../../../store/slices/navigationSlice";
import {
  checkUnfinishedMatch,
  discardUnfinishedMatch,
  StaleUserError,
} from "../../../services/hydrationService";
import type { TrackedMatch } from "../../../db/ttaDatabase";
import { MatchStudioCard } from "./MatchStudioCard";

export interface MainDashboardProps {
  onResumeMatch?: (matchId: string, teamId: string) => Promise<void>;
  /** Shows the administrator-only Match Studio card; hidden unless explicitly granted. */
  isGlobalAdmin?: boolean;
}

interface ActiveOperation {
  userId: string;
  token: string;
  type: "resume" | "discard";
}

let tokenCounter = 0;
const generateToken = (): string =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `op-${String(Date.now())}-${String(++tokenCounter)}`;

export const MainDashboard: React.FC<MainDashboardProps> = ({
  onResumeMatch,
  isGlobalAdmin = false,
}) => {
  const dispatch = useDispatch();
  const { user, logout } = useAuth0();

  const currentUserId = user?.sub ?? user?.email;
  const currentUserIdRef = useRef(currentUserId);

  useLayoutEffect(() => {
    currentUserIdRef.current = currentUserId;
  }, [currentUserId]);

  const [unfinishedMatch, setUnfinishedMatch] = useState<TrackedMatch | null>(
    null,
  );
  const [checkedUserId, setCheckedUserId] = useState<string | undefined>(
    undefined,
  );

  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  // Synchronously reset error during render when user account changes (React recommended pattern)
  const [prevUserId, setPrevUserId] = useState(currentUserId);
  if (currentUserId !== prevUserId) {
    setPrevUserId(currentUserId);
    setRecoveryError(null);
  }

  const isCheckingMatch = checkedUserId !== currentUserId;

  const [activeOp, setActiveOp] = useState<ActiveOperation | null>(null);

  const isCurrentOp = Boolean(
    activeOp && currentUserId && activeOp.userId === currentUserId,
  );
  const isResuming = isCurrentOp && activeOp?.type === "resume";
  const isDiscarding = isCurrentOp && activeOp?.type === "discard";
  const isRecoveryBusy = isCurrentOp;

  const activeUnfinishedMatch =
    unfinishedMatch && currentUserId && unfinishedMatch.userId === currentUserId
      ? unfinishedMatch
      : null;

  useEffect(() => {
    let isMounted = true;

    const checkForInterruptedMatch = async () => {
      try {
        const match = await checkUnfinishedMatch(currentUserId);
        if (isMounted) {
          setUnfinishedMatch(match);
          setCheckedUserId(currentUserId);
        }
      } catch (err) {
        console.error("Failed to check unfinished match:", err);
      }
    };

    void checkForInterruptedMatch();
    return () => {
      isMounted = false;
    };
  }, [currentUserId]);

  const handleResume = useCallback(async () => {
    if (!activeUnfinishedMatch || isRecoveryBusy || !currentUserId) return;
    setRecoveryError(null);

    const teamToResume = (
      activeUnfinishedMatch.trackedTeamId ||
      activeUnfinishedMatch.selectedTeamId ||
      activeUnfinishedMatch.homeTeamId ||
      activeUnfinishedMatch.guestTeamId ||
      ""
    ).trim();

    if (!teamToResume) {
      const errMessage = "Missing team identity for interrupted match.";
      console.error(
        "Failed to resume unfinished match:",
        new Error(errMessage),
      );
      setRecoveryError(errMessage);
      return;
    }

    const initiatedUserId = currentUserId;
    const token = generateToken();
    setActiveOp({ userId: initiatedUserId, token, type: "resume" });
    try {
      if (onResumeMatch) {
        await onResumeMatch(activeUnfinishedMatch.id, teamToResume);
      }
    } catch (err) {
      if (currentUserIdRef.current !== initiatedUserId) return;
      console.error("Failed to resume unfinished match:", err);
      const errorMessage =
        err instanceof Error && err.message.trim()
          ? err.message
          : "Failed to resume match. Please check match data or discard session.";
      setRecoveryError(errorMessage);
    } finally {
      setActiveOp((prev) =>
        prev?.userId === initiatedUserId && prev?.token === token ? null : prev,
      );
    }
  }, [activeUnfinishedMatch, isRecoveryBusy, currentUserId, onResumeMatch]);

  const handleDiscard = useCallback(async () => {
    if (!activeUnfinishedMatch || isRecoveryBusy || !currentUserId) return;
    setRecoveryError(null);

    const initiatedUserId = currentUserId;
    const matchIdToDiscard = activeUnfinishedMatch.id;
    const teamToDiscard =
      activeUnfinishedMatch.trackedTeamId ||
      activeUnfinishedMatch.selectedTeamId ||
      "";
    const token = generateToken();
    setActiveOp({ userId: initiatedUserId, token, type: "discard" });
    try {
      const checkFreshness = () => {
        if (currentUserIdRef.current !== initiatedUserId) {
          throw new StaleUserError();
        }
      };
      await discardUnfinishedMatch(
        matchIdToDiscard,
        teamToDiscard,
        checkFreshness,
        initiatedUserId,
      );
      if (currentUserIdRef.current === initiatedUserId) {
        setUnfinishedMatch((prev) =>
          prev?.id === matchIdToDiscard ? null : prev,
        );
      }
    } catch (err) {
      if (
        err instanceof StaleUserError ||
        (err instanceof Error && err.name === "StaleUserError")
      ) {
        return;
      }
      if (currentUserIdRef.current !== initiatedUserId) return;
      console.error("Failed to discard unfinished match:", err);
      const errorMessage =
        err instanceof Error && err.message.trim()
          ? err.message
          : "Failed to discard unfinished match.";
      setRecoveryError(errorMessage);
    } finally {
      setActiveOp((prev) =>
        prev?.userId === initiatedUserId && prev?.token === token ? null : prev,
      );
    }
  }, [activeUnfinishedMatch, isRecoveryBusy, currentUserId]);

  const handleLogout = () => {
    void logout({ logoutParams: { returnTo: window.location.origin } });
  };

  return (
    <div className="w-full max-w-sm mx-auto flex flex-col flex-1 p-4 bg-gray-950 text-gray-100 overflow-y-auto">
      <header className="flex items-center justify-between pb-4 border-b border-gray-800 mb-6">
        <div className="flex flex-col min-w-0 pr-2">
          <span className="text-[10px] uppercase font-bold text-gray-500">
            Logged in as
          </span>
          <span className="text-xs font-semibold text-emerald-400 truncate">
            {user?.email || user?.name || "User"}
          </span>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          className="text-xs bg-red-950/60 hover:bg-red-900 border border-red-800/80 text-red-200 px-3 py-1.5 rounded-lg transition-colors font-medium cursor-pointer"
        >
          Log Out
        </button>
      </header>

      {activeUnfinishedMatch && (
        <section
          aria-label="Session Recovery Prompt"
          className="mb-6 p-4 bg-amber-950/40 border border-amber-600/60 rounded-2xl shadow-xl flex flex-col space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-black uppercase tracking-wider text-amber-400 flex items-center space-x-1.5">
              <span>⚠️</span>
              <span>Interrupted Match Found</span>
            </span>
            <span className="text-[10px] text-amber-300/80 font-mono">
              ID: {activeUnfinishedMatch.id.slice(0, 8)}...
            </span>
          </div>

          <p className="text-[11px] text-gray-300 leading-relaxed">
            An active unfinished match session was detected in local storage.
            Would you like to resume tracking?
          </p>

          {recoveryError && (
            <div
              role="alert"
              className="p-2 text-[11px] bg-red-900/50 border border-red-800 text-red-200 rounded-lg text-center font-medium"
            >
              {recoveryError}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              disabled={isRecoveryBusy}
              onClick={() => void handleResume()}
              className="py-2.5 px-3 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white font-black uppercase text-[10px] rounded-xl transition-all tracking-wider text-center cursor-pointer"
            >
              {isResuming ? "Resuming..." : "Resume Match"}
            </button>
            <button
              type="button"
              disabled={isRecoveryBusy}
              onClick={() => void handleDiscard()}
              className="py-2.5 px-3 bg-rose-950/80 hover:bg-rose-900 border border-rose-800/80 text-rose-200 disabled:opacity-50 font-bold uppercase text-[10px] rounded-xl transition-all text-center cursor-pointer"
            >
              {isDiscarding ? "Discarding..." : "Discard Match"}
            </button>
          </div>
        </section>
      )}

      <h2 className="text-sm font-black uppercase text-blue-500 mb-6 text-center tracking-wider">
        TTA Hub Navigation
      </h2>

      <div className="space-y-4 flex-1 flex flex-col justify-center">
        {!isCheckingMatch && !activeUnfinishedMatch && (
          <button
            type="button"
            onClick={() => dispatch(setCurrentView("QUICK_START"))}
            className="p-4 bg-linear-to-r from-blue-900/40 to-indigo-900/40 hover:from-blue-900/60 hover:to-indigo-900/60 border border-blue-700/50 rounded-2xl text-left transition-all shadow-lg group cursor-pointer"
          >
            <div className="flex items-center justify-between mb-1">
              <h3 className="text-sm font-black uppercase text-blue-400 group-hover:text-blue-300">
                Quick Start Match
              </h3>
              <span className="text-xs text-blue-400 font-bold group-hover:translate-x-1 transition-transform">
                →
              </span>
            </div>
            <p className="text-[11px] text-gray-400 leading-tight">
              Create an instant match, select sport and configuration, and
              record player actions in real-time.
            </p>
          </button>
        )}

        <button
          type="button"
          onClick={() => dispatch(setCurrentView("MY_MATCHES"))}
          className="p-4 bg-linear-to-r from-emerald-900/40 to-teal-900/40 hover:from-emerald-900/60 hover:to-teal-900/60 border border-emerald-700/50 rounded-2xl text-left transition-all shadow-lg group cursor-pointer"
        >
          <div className="flex items-center justify-between mb-1">
            <h3 className="text-sm font-black uppercase text-emerald-400 group-hover:text-emerald-300">
              My Tracked Matches
            </h3>
            <span className="text-xs text-emerald-400 font-bold group-hover:translate-x-1 transition-transform">
              →
            </span>
          </div>
          <p className="text-[11px] text-gray-400 leading-tight">
            View completed matches, analyze team summary and detailed player TTA
            reports, or share matches.
          </p>
        </button>

        <button
          type="button"
          onClick={() => dispatch(setCurrentView("TOURNAMENTS"))}
          className="p-4 bg-linear-to-r from-purple-900/40 to-fuchsia-900/40 hover:from-purple-900/60 hover:to-fuchsia-900/60 border border-purple-700/50 rounded-2xl text-left transition-all shadow-lg group cursor-pointer"
        >
          <div className="flex items-center justify-between mb-1">
            <h3 className="text-sm font-black uppercase text-purple-400 group-hover:text-purple-300">
              Tournaments
            </h3>
            <span className="text-xs text-purple-400 font-bold group-hover:translate-x-1 transition-transform">
              →
            </span>
          </div>
          <p className="text-[11px] text-gray-400 leading-tight">
            Browse real tournaments, schedules, scores, team rosters, and match
            lineups.
          </p>
        </button>

        {isGlobalAdmin && (
          <MatchStudioCard
            onOpen={() => dispatch(setCurrentView("MATCH_STUDIO"))}
          />
        )}
      </div>
    </div>
  );
};

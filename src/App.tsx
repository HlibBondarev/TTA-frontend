import React from "react";
import { TTAConsole } from "./features/matches/components/TTAConsole";
import { MatchSetupWizard } from "./features/setup/components/MatchSetupWizard";
import { MainDashboard } from "./features/dashboard/components/MainDashboard";
import { MyMatchesView } from "./features/matches/components/MyMatchesView";
import { TournamentsView } from "./features/tournaments/components/TournamentsView";
import { MatchStudioView } from "./features/match-studio/components/MatchStudioView";
import { useAppSession } from "./hooks/useAppSession";
import type { AppCurrentView } from "./store/slices/navigationSlice";

/** Views that show the dashboard; Match Studio falls back to it without administrator rights. */
const DASHBOARD_VIEWS: ReadonlySet<AppCurrentView> = new Set([
  "HUB",
  "AUTH_GATE",
  "MATCH_STUDIO",
]);

export const App: React.FC = () => {
  const {
    isInitializing,
    isLoading,
    isAuthenticated,
    loginWithRedirect,
    currentView,
    activeMatchId,
    isGlobalAdmin,
    handleQuickStart,
    handleStartMatch,
    handleResumeMatch,
  } = useAppSession();

  if (isInitializing || isLoading) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-gray-950 text-gray-100 font-medium text-sm">
        Initializing application...
      </div>
    );
  }

  // Auth Gate: Unauthenticated users are gated at the Welcome screen
  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-gray-950 text-gray-100 flex flex-col items-center justify-center p-6 text-center">
        <div className="w-full max-w-xs space-y-6">
          <header className="space-y-2">
            <h1 className="text-xl font-black uppercase text-blue-500 tracking-wider">
              TTA Match Recorder
            </h1>
            <p className="text-xs text-gray-400">
              Technical & Tactical Actions recording and match performance
              analytics.
            </p>
          </header>

          <button
            type="button"
            onClick={() => void loginWithRedirect()}
            className="w-full py-4 bg-indigo-600 hover:bg-indigo-500 text-white font-black uppercase rounded-xl transition-all shadow-lg text-xs tracking-wider"
          >
            Log In / Register
          </button>
        </div>
      </div>
    );
  }

  // Active Match Mode or explicit CONSOLE view: Show Console
  if (activeMatchId || currentView === "CONSOLE") {
    return (
      <div className="min-h-screen bg-gray-950 text-gray-100 flex flex-col justify-between p-4">
        <TTAConsole />
      </div>
    );
  }

  // Fail closed: the desktop workspace opens only once the administrator role is confirmed.
  if (currentView === "MATCH_STUDIO" && isGlobalAdmin) {
    return (
      <div className="min-h-screen bg-gray-950 text-gray-100 p-4">
        <div className="w-full max-w-[1600px] mx-auto">
          <MatchStudioView />
        </div>
      </div>
    );
  }

  // Authenticated Dashboard & Hub View Router
  return (
    <div className="min-h-screen bg-gray-950 text-gray-100 flex flex-col justify-between p-4">
      {DASHBOARD_VIEWS.has(currentView) && (
        <MainDashboard
          onResumeMatch={handleResumeMatch}
          isGlobalAdmin={isGlobalAdmin}
        />
      )}
      {currentView === "QUICK_START" && (
        <MatchSetupWizard onQuickStart={handleQuickStart} />
      )}
      {currentView === "MY_MATCHES" && <MyMatchesView />}
      {currentView === "TOURNAMENTS" && (
        <TournamentsView onStartTournamentMatch={handleStartMatch} />
      )}
    </div>
  );
};

export default App;

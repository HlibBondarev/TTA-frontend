import React, { useState } from "react";
import { useDispatch } from "react-redux";
import {
  DESKTOP_MIN_WIDTH_PX,
  useDesktopViewport,
} from "../../../hooks/useDesktopViewport";
import { navigateToHub } from "../../../store/slices/navigationSlice";
import { useStudioConfirm } from "../hooks/studioConfirmContext";
import { useStudioConnection } from "../hooks/useStudioConnection";
import type { StudioConnection } from "../utils/studioConnectionStorage";
import { EngineSettingsDialog } from "./EngineSettingsDialog";
import { ProjectsHub } from "./ProjectsHub";
import { ProjectWorkspace } from "./ProjectWorkspace";
import { StudioConfirmProvider } from "./StudioConfirmProvider";
import { StudioButton } from "./StudioControls";
import { StudioHeader } from "./StudioHeader";

const DesktopOnlyNotice: React.FC<{ onBackToMenu: () => void }> = ({
  onBackToMenu,
}) => (
  <section
    aria-labelledby="studio-desktop-only-title"
    className="mx-auto max-w-sm space-y-4 rounded-2xl border border-gray-800 bg-gray-900 p-6 text-center"
  >
    <h1
      id="studio-desktop-only-title"
      className="text-base font-black uppercase text-amber-400"
    >
      Match Studio
    </h1>
    <p className="text-xs leading-relaxed text-gray-300">
      {`Match Studio requires a desktop screen (≥ ${DESKTOP_MIN_WIDTH_PX}px). Widen the window to continue; an open project stays as it is.`}
    </p>
    <StudioButton onClick={onBackToMenu}>Back to Menu</StudioButton>
  </section>
);

interface StudioWorkspaceProps {
  hasUnsavedWork: boolean;
  onUnsavedWorkChange: (hasUnsavedWork: boolean) => void;
  /** Runs an action that closes the open project, after a question if work would be lost. */
  onLeave: (action: () => void) => void;
  onBackToMenu: () => void;
}

const StudioWorkspace: React.FC<StudioWorkspaceProps> = ({
  hasUnsavedWork,
  onUnsavedWorkChange,
  onLeave,
  onBackToMenu,
}) => {
  const { connection, client, status, statusMessage, ...settings } =
    useStudioConnection();
  const [projectId, setProjectId] = useState<string | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const closeProject = () => setProjectId(null);

  const saveConnection = (next: StudioConnection) => {
    // Another engine has other projects.
    if (next.baseUrl !== connection.baseUrl) closeProject();
    settings.saveConnection(next);
  };

  return (
    <>
      <div inert={isSettingsOpen} className="space-y-4">
        <StudioHeader
          status={status}
          message={statusMessage}
          onBackToMenu={onBackToMenu}
          onOpenSettings={() => setIsSettingsOpen(true)}
        />
        {projectId ? (
          <ProjectWorkspace
            key={projectId}
            client={client}
            projectId={projectId}
            onBack={() => onLeave(closeProject)}
            onUnsavedWorkChange={onUnsavedWorkChange}
          />
        ) : (
          <ProjectsHub client={client} onOpenProject={setProjectId} />
        )}
      </div>
      <EngineSettingsDialog
        isOpen={isSettingsOpen}
        connection={connection}
        isUrlLocked={hasUnsavedWork}
        onSave={saveConnection}
        onClearKey={settings.clearApiKey}
        onClose={() => setIsSettingsOpen(false)}
      />
    </>
  );
};

const MatchStudioContent: React.FC = () => {
  const dispatch = useDispatch();
  const confirm = useStudioConfirm();
  const isDesktop = useDesktopViewport();
  // The workspace starts on a desktop screen and then survives a narrow window, only hidden.
  const [hasStarted, setHasStarted] = useState(isDesktop);
  if (isDesktop && !hasStarted) setHasStarted(true);
  const [hasUnsavedWork, setHasUnsavedWork] = useState(false);

  const leave = (action: () => void) => {
    if (!hasUnsavedWork) {
      action();
      return;
    }
    confirm({
      title: "Unsaved Changes",
      message:
        "The project has changes that are not saved, or a scan is still running. They are lost when you leave.",
      confirmLabel: "Leave Without Saving",
      onConfirm: action,
    });
  };
  const goToMenu = () => leave(() => dispatch(navigateToHub()));

  return (
    <>
      {!isDesktop && <DesktopOnlyNotice onBackToMenu={goToMenu} />}
      {hasStarted && (
        <div hidden={!isDesktop}>
          <StudioWorkspace
            hasUnsavedWork={hasUnsavedWork}
            onUnsavedWorkChange={setHasUnsavedWork}
            onLeave={leave}
            onBackToMenu={goToMenu}
          />
        </div>
      )}
    </>
  );
};

/**
 * Desktop workspace for administrators: binds the videos and the paper protocol of a match to a
 * project of the local engine, and runs the stitch and the analysis of both teams.
 */
export const MatchStudioView: React.FC = () => (
  <StudioConfirmProvider>
    <MatchStudioContent />
  </StudioConfirmProvider>
);

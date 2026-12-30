import React, { useEffect, useRef } from "react";
import { usePlayerShortcuts } from "../hooks/usePlayerShortcuts";
import { useReentryLoupe } from "../hooks/useReentryLoupe";
import { useReviewVideo } from "../hooks/useReviewVideo";
import { useSubstitutionPass } from "../hooks/useSubstitutionPass";
import type { StudioEngineClient } from "../services/studioEngineClient";
import type {
  StudioAnalysisDraft,
  StudioProject,
} from "../types/studioEngineTypes";
import { getFrameSize, isShownAt } from "../utils/frameGeometry";
import type { StudioProjectEdits } from "../utils/projectEditUtils";
import { suggestStarters } from "../utils/teamBoardUtils";
import { FrameOverlay } from "./FrameOverlay";
import { QuickJumpStrip } from "./QuickJumpStrip";
import { ReentryLoupePanel } from "./ReentryLoupePanel";
import { StudioNotice } from "./StudioControls";
import { StudioVideoPlayer } from "./StudioVideoPlayer";
import { SubstitutionLogPanel } from "./SubstitutionLogPanel";
import { SubstitutionWarningsPanel } from "./SubstitutionWarningsPanel";
import { TeamCapBoard } from "./TeamCapBoard";

export interface SubstitutionWorkspaceProps {
  client: StudioEngineClient;
  project: StudioProject;
  draft: StudioAnalysisDraft;
  /** Whether the step is shown; the video pauses while it is not. */
  isActive: boolean;
  onEdit: (changes: StudioProjectEdits) => void;
}

/** Columns for the video and the boards beside it, by the number of boards. */
const GRID_COLUMNS: readonly string[] = [
  "grid-cols-1",
  "grid-cols-[minmax(0,1fr)_minmax(0,3.4fr)]",
  "grid-cols-[minmax(0,1fr)_minmax(0,2.4fr)_minmax(0,1fr)]",
];

/**
 * Review video between the boards of the teams, with the substitutions and the warnings below.
 *
 * Mount it anew (`key`) for another video, because all times refer to it.
 */
export const SubstitutionWorkspace: React.FC<SubstitutionWorkspaceProps> = ({
  client,
  project,
  draft,
  isActive,
  onEdit,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const pass = useSubstitutionPass(project, draft, onEdit);
  const { periods, period, boards, warnings, playback, editor } = pass;
  const { videoRef, seek } = playback;
  const { projectId } = project;
  const source = useReviewVideo(client, projectId, videoRef);
  const reentry = useReentryLoupe(client, projectId, source.access, playback);
  const { region, capture } = reentry.loupe;

  usePlayerShortcuts(containerRef, {
    togglePlay: playback.togglePlay,
    step: playback.step,
    clearSelection: reentry.isSelecting
      ? reentry.stopSelecting
      : editor.clearSelection,
  });
  useEffect(() => {
    if (!isActive) videoRef.current?.pause();
  }, [isActive, videoRef]);

  const [firstBoard, secondBoard] = boards.map((board) => (
    <TeamCapBoard
      key={board.side}
      board={board}
      editor={editor}
      periods={periods}
      suggestion={suggestStarters(project, periods, board)}
      onSeek={seek}
    />
  ));

  return (
    <div ref={containerRef} className="space-y-4">
      <div className={`grid items-start gap-4 ${GRID_COLUMNS[boards.length]}`}>
        {firstBoard}
        <div className="space-y-3">
          <StudioVideoPlayer
            playback={playback}
            source={source}
            deadInterval={pass.deadInterval}
            overlay={
              <FrameOverlay
                frame={getFrameSize(project, draft)}
                loupeBox={
                  isShownAt(region, playback.currentSec) ? region.box : null
                }
                isSelecting={reentry.isSelecting}
                onSelect={(box) => capture(box)}
              />
            }
          />
          {period ? (
            <QuickJumpStrip
              periods={periods}
              period={period}
              restarts={pass.restarts}
              warnings={warnings}
              currentSec={playback.currentSec}
              onSeek={seek}
            />
          ) : (
            <StudioNotice tone="error">
              The draft does not tell where the periods are. Analyze the match
              again.
            </StudioNotice>
          )}
          <ReentryLoupePanel reentry={reentry} />
        </div>
        {secondBoard}
      </div>
      <div className="grid grid-cols-2 items-start gap-4">
        {period && (
          <SubstitutionLogPanel
            periodNumber={period.periodNumber}
            boards={boards}
            editor={editor}
            onSeek={seek}
          />
        )}
        <SubstitutionWarningsPanel
          warnings={warnings}
          visualHints={pass.visualHints}
          onSeek={seek}
        />
      </div>
    </div>
  );
};

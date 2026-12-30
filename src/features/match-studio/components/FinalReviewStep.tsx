import React, { useEffect, useRef, useState } from "react";
import { useStudioConfirm } from "../hooks/studioConfirmContext";
import { useFinalReview } from "../hooks/useFinalReview";
import type { ReviewEditor, ReviewNotice } from "../hooks/useReviewEdits";
import { useReviewShortcuts } from "../hooks/useReviewShortcuts";
import type { UseStudioDraftResult } from "../hooks/useStudioDraft";
import type { UseStudioProjectResult } from "../hooks/useStudioProject";
import type { StudioEngineClient } from "../services/studioEngineClient";
import type {
  StudioAnalysisDraft,
  StudioDraftEvent,
  StudioProject,
} from "../types/studioEngineTypes";
import { findDeadInterval } from "../utils/deadTimeSkipUtils";
import { getFrameSize, isShownAt } from "../utils/frameGeometry";
import { editEvent, type ReviewContent } from "../utils/reviewEditUtils";
import { describeEvent, NO_FILTER } from "../utils/reviewTimelineUtils";
import { findSpatialPartner, placeEvent } from "../utils/spatialSyncUtils";
import type { StudioStepId } from "../utils/studioSteps";
import { DraftStep } from "./DraftStep";
import type { EditSelectedEvent } from "./EventInspector";
import { EvidencePanel } from "./EvidencePanel";
import { FrameOverlay } from "./FrameOverlay";
import { PublishPanel } from "./PublishPanel";
import { ReviewPanel, type ReviewTab } from "./ReviewPanel";
import { SpatialMapsPanel, type SpatialPlacement } from "./SpatialMapsPanel";
import {
  StudioBadge,
  StudioButton,
  StudioKeycap,
  StudioNotice,
} from "./StudioControls";
import { StudioVideoPlayer } from "./StudioVideoPlayer";

const STEP_TITLE = "Final Review & Publish";

const NOTICES: Readonly<Record<ReviewNotice, string>> = {
  restored: "Your edits of an earlier visit are back.",
  discarded:
    "The draft has changed since your last edits, so they were discarded. Review the events of the new draft.",
};

/** Takes changes back and tells where they are kept. */
const ReviewToolbar: React.FC<{ editor: ReviewEditor }> = ({ editor }) => {
  const confirm = useStudioConfirm();
  const { hasEdits, hasUnpublishedEdits, notice, undoLabel } = editor;
  const { isStored, hasStorageConflict } = editor;
  const requestReset = () =>
    confirm({
      title: "Reset Review Edits",
      message:
        "All edits of the final review are lost: events, time anchors and the fields of the match. The draft of the analysis is shown again.",
      confirmLabel: "Reset Edits",
      onConfirm: editor.reset,
    });
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3">
        <StudioButton disabled={undoLabel === null} onClick={editor.undo}>
          Undo Last Change
        </StudioButton>
        {undoLabel && (
          <span className="text-[11px] text-gray-400">{undoLabel}</span>
        )}
        <span className="ml-auto flex items-center gap-3">
          <StudioBadge tone={hasUnpublishedEdits ? "warning" : "neutral"}>
            {hasUnpublishedEdits ? "Unpublished edits" : "No unpublished edits"}
          </StudioBadge>
          <StudioButton
            variant="danger"
            disabled={!hasEdits}
            onClick={requestReset}
          >
            Reset Review Edits
          </StudioButton>
        </span>
      </div>
      {notice && (
        <StudioNotice
          tone="info"
          actions={
            <StudioButton onClick={editor.dismissNotice}>Dismiss</StudioButton>
          }
        >
          {NOTICES[notice]}
        </StudioNotice>
      )}
      {hasEdits && !isStored && !hasStorageConflict && (
        <StudioNotice tone="warning">
          This browser cannot store your edits. Publish the match before you
          close or reload the page.
        </StudioNotice>
      )}
    </div>
  );
};

/** Stays in view, because it matters for every edit, wherever on the page that is made. */
const StorageConflictNotice: React.FC = () => (
  <div className="sticky top-2 z-10 rounded-xl bg-gray-950">
    <StudioNotice tone="warning">
      Another tab updated this review. Reload the page before making further
      changes to avoid overwriting its edits.
    </StudioNotice>
  </div>
);

/** The bracket keys have other letters on a Ukrainian keyboard, so their place is told, too. */
const ShortcutLegend: React.FC = () => (
  <>
    <StudioKeycap>[</StudioKeycap> <StudioKeycap>]</StudioKeycap>
    {" (keys next to P): prev/next review · "}
    <StudioKeycap>1</StudioKeycap>
    {": accept top candidate · "}
    <StudioKeycap>C</StudioKeycap>
    {": confirm · "}
    <StudioKeycap>Esc</StudioKeycap>
    {": clear"}
  </>
);

export interface FinalReviewStepProps {
  client: StudioEngineClient;
  project: StudioProject;
  studio: Pick<UseStudioProjectResult, "isDirty" | "pendingAction" | "save">;
  /** Draft that this step shares with the substitutions. */
  draftState: UseStudioDraftResult;
  editor: ReviewEditor;
  /** Whether the step is shown; it stays mounted while another one is. */
  isActive: boolean;
  onOpenStep: (step: StudioStepId) => void;
  onOpenMyMatches: () => void;
}

interface FinalReviewWorkspaceProps extends FinalReviewStepProps {
  /** The latest draft that could be loaded. */
  draft: StudioAnalysisDraft;
}

/** Mount it anew (`key`) for another video, because all times refer to it. */
const FinalReviewWorkspace: React.FC<FinalReviewWorkspaceProps> = ({
  client,
  project,
  studio,
  draft,
  draftState,
  editor,
  isActive,
  onOpenStep,
  onOpenMyMatches,
}) => {
  const containerRef = useRef<HTMLElement>(null);
  const [tab, setTab] = useState<ReviewTab>("events");
  const review = useFinalReview(client, project, draft, editor);
  const { playback, video, selection, evidence, sighting, timeline } = review;
  const { labelEvent } = review;
  const { sportConfiguration, eventDefinitionPairs } = project.studioSnapshot;
  const pairs = eventDefinitionPairs ?? [];
  const { selected } = selection;
  const { videoRef, currentSec } = playback;
  const { region } = evidence.loupe;
  const partner =
    selected && findSpatialPartner(selection.events, selected, pairs);

  useEffect(() => {
    if (!isActive) videoRef.current?.pause();
  }, [isActive, videoRef]);

  const changeSelected = (
    label: string,
    change: (content: ReviewContent, event: StudioDraftEvent) => ReviewContent,
    mergeKey?: string,
  ) => {
    if (!selected) return;
    editor.edit(
      `${label} · ${describeEvent(selected, labelEvent)}`,
      (content) => change(content, selected),
      mergeKey && `${selected.id}/${mergeKey}`,
    );
  };
  const editSelected: EditSelectedEvent = (label, changes, mergeKey) =>
    changeSelected(
      label,
      (content, { id }) => editEvent(content, id, changes),
      mergeKey,
    );
  /** Places the event of the other team in the same step, so `undo` takes back both. */
  const placeSelected = ({ label, changes, map, isSynced }: SpatialPlacement) =>
    changeSelected(
      label,
      (content, event) =>
        placeEvent(content, event, changes, isSynced ? partner : null, pairs),
      map,
    );
  useReviewShortcuts(containerRef, {
    review,
    isListShown: tab === "events",
    showList: () => setTab("events"),
    onEdit: editSelected,
  });
  /** Shows an event that a message names, even if the list is somewhere else. */
  const showEvent = (eventId: string) => {
    setTab("events");
    selection.setFilter(NO_FILTER);
    selection.select(eventId);
    containerRef.current?.scrollIntoView?.({ block: "start" });
  };

  return (
    <section ref={containerRef} aria-label={STEP_TITLE} className="space-y-4">
      <ReviewToolbar editor={editor} />
      {editor.hasStorageConflict && <StorageConflictNotice />}
      <div className="grid grid-cols-[minmax(0,6fr)_minmax(0,5fr)] items-start gap-4">
        <div className="space-y-4">
          <StudioVideoPlayer
            playback={playback}
            source={video}
            deadInterval={findDeadInterval(timeline.deadIntervals, currentSec)}
            shortcuts={<ShortcutLegend />}
            overlay={
              <FrameOverlay
                frame={getFrameSize(project, draft)}
                actorBox={sighting?.box ?? null}
                isActorShown={isShownAt(sighting, currentSec)}
                loupeBox={isShownAt(region, currentSec) ? region.box : null}
                isSelecting={evidence.isSelecting}
                onSelect={evidence.captureArea}
              />
            }
          />
          <EvidencePanel
            client={client}
            projectId={project.projectId}
            access={video.access}
            evidence={evidence}
            event={selected}
          />
          <SpatialMapsPanel
            event={selected}
            partner={partner}
            pairs={pairs}
            labelEvent={labelEvent}
            configuration={sportConfiguration}
            onPlace={placeSelected}
          />
        </div>
        <ReviewPanel
          tab={tab}
          onTabChange={setTab}
          review={review}
          editor={editor}
          onEditEvent={editSelected}
          onOpenSubstitutions={() => onOpenStep("substitutions")}
        />
      </div>
      <PublishPanel
        review={review}
        editor={editor}
        project={project}
        studio={studio}
        draftState={draftState}
        onShowEvent={showEvent}
        onOpenMyMatches={onOpenMyMatches}
      />
    </section>
  );
};

/** Fourth and fifth step: checks the events of both teams against the video and publishes them. */
export const FinalReviewStep: React.FC<FinalReviewStepProps> = (props) => (
  <DraftStep
    title={STEP_TITLE}
    description="Check the events of both teams against the video and publish them to TTA."
    project={props.project}
    draftState={props.draftState}
    onOpenStep={props.onOpenStep}
  >
    {(draft) => (
      <FinalReviewWorkspace
        key={props.project.stitchState.completedAt}
        {...props}
        draft={draft}
      />
    )}
  </DraftStep>
);

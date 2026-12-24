import React, { useId, useState } from "react";
import type { ResolutionDelta } from "../hooks/useStudioDraft";
import type { UseStudioProjectResult } from "../hooks/useStudioProject";
import type { StudioAnalysisDraft } from "../types/studioEngineTypes";
import { StudioButton, StudioNotice, StudioPanel } from "./StudioControls";

const formatChange = (label: string, before: number, after: number): string => {
  const difference = after - before;
  const sign = difference > 0 ? "+" : "−";
  const change = difference === 0 ? "±0" : `${sign}${Math.abs(difference)}`;
  return `${label} ${before} → ${after} (${change})`;
};

const describeDelta = ({ before, after }: ResolutionDelta): string =>
  [
    `Revision ${before.revision} → ${after.revision}`,
    formatChange(
      "resolved",
      before.resolvedActorCount,
      after.resolvedActorCount,
    ),
    formatChange(
      "unresolved",
      before.unresolvedActorCount,
      after.unresolvedActorCount,
    ),
    formatChange("warnings", before.warningCount, after.warningCount),
  ].join(" · ");

export interface ReattributeBarProps extends Pick<
  UseStudioProjectResult,
  "pendingAction" | "failure"
> {
  draft: StudioAnalysisDraft;
  delta: ResolutionDelta | null;
  /** Why the draft cannot be updated now; `null` when it can. */
  blocker: string | null;
  onReattribute: (rescanUnresolvedCrops: boolean) => void;
  onContinue: () => void;
}

/** Applies the entered players to the events of the draft. */
export const ReattributeBar: React.FC<ReattributeBarProps> = ({
  draft,
  delta,
  pendingAction,
  failure,
  blocker,
  onReattribute,
  onContinue,
}) => {
  const rescanId = useId();
  const [isRescanChosen, setIsRescanChosen] = useState(false);
  const { resolvedActorCount, unresolvedActorCount, attributionWarnings } =
    draft.diagnostics;
  const isRunning = pendingAction === "reattribute";

  const reattribute = () => {
    onReattribute(isRescanChosen);
    // A paid rescan has to be chosen again every time.
    setIsRescanChosen(false);
  };

  return (
    <StudioPanel
      title="Re-attribution"
      description="Saves the players and finds out again who performed every event, among those in the water."
      actions={
        <>
          <StudioButton
            variant="primary"
            disabled={pendingAction !== null || blocker !== null}
            onClick={reattribute}
          >
            {isRunning
              ? "Re-attributing…"
              : "Re-attribute TTAs from Active Lineups"}
          </StudioButton>
          <StudioButton onClick={onContinue}>
            Continue to Final Review
          </StudioButton>
        </>
      }
    >
      <div className="flex items-center justify-between gap-4 text-xs text-gray-200">
        <span>
          {`Draft revision ${draft.revision} · ${resolvedActorCount} resolved · ${unresolvedActorCount} unresolved`}
        </span>
        <span className="flex items-center gap-2">
          <input
            id={rescanId}
            type="checkbox"
            checked={isRescanChosen}
            disabled={isRunning}
            onChange={(event) => setIsRescanChosen(event.target.checked)}
          />
          <label htmlFor={rescanId}>
            Also rescan unresolved cap crops with Gemini (paid)
          </label>
        </span>
      </div>
      {delta && (
        <StudioNotice tone="success">{describeDelta(delta)}</StudioNotice>
      )}
      {/* The engine also succeeds when a chosen rescan was not possible, and tells it here. */}
      {attributionWarnings.map((warning) => (
        <StudioNotice key={warning} tone="warning">
          {warning}
        </StudioNotice>
      ))}
      {failure?.action === "reattribute" && (
        <StudioNotice tone="error">{failure.message}</StudioNotice>
      )}
      {blocker && <StudioNotice tone="info">{blocker}</StudioNotice>}
    </StudioPanel>
  );
};

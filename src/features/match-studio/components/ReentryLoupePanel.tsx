import React from "react";
import type { ReentryLoupe } from "../hooks/useReentryLoupe";
import { LoupeToolbar, LoupeViewer } from "./LoupeViewer";
import { StudioButton, StudioNotice } from "./StudioControls";

const IDLE_HINTS = {
  withPreset:
    "Pause the video when somebody enters the water, and zoom on the re-entry box to read the cap.",
  withoutPreset:
    "Select the corner where substitutes enter the water and save it, so that one click enlarges it from then on.",
} as const;

const CLEAR_LABEL = "Clear Re-entry Box";

/** Original video beside the boards. It only takes a few lines until something is enlarged. */
export const ReentryLoupePanel: React.FC<{ reentry: ReentryLoupe }> = ({
  reentry,
}) => {
  const { loupe, preset, savePreset, zoomOnPreset, removePreset } = reentry;
  return (
    <section
      aria-label="Native 4K/6.2K Loupe"
      className="space-y-2 rounded-xl border border-gray-800 bg-gray-900/60 p-3"
    >
      <LoupeToolbar
        selection={reentry}
        zoomLabel="Zoom Re-entry Box"
        onZoom={zoomOnPreset}
      >
        <StudioButton
          disabled={!savePreset}
          title="Keeps the enlarged area for this project"
          onClick={() => savePreset?.()}
        >
          Save as Re-entry Box
        </StudioButton>
        {preset.box && (
          <StudioButton onClick={removePreset}>{CLEAR_LABEL}</StudioButton>
        )}
        {loupe.region && (
          <StudioButton title="Closes the enlarged area" onClick={loupe.clear}>
            Clear
          </StudioButton>
        )}
      </LoupeToolbar>
      {!preset.isStored && !preset.isRemovalFailed && (
        <StudioNotice tone="warning">
          This browser cannot store the re-entry box, so it is lost when you
          close or reload the page.
        </StudioNotice>
      )}
      {preset.isRemovalFailed && (
        <StudioNotice tone="warning">
          {`This browser could not remove the stored re-entry box, so it may come back after a reload. Choose "${CLEAR_LABEL}" to try again.`}
        </StudioNotice>
      )}
      <LoupeViewer
        loupe={loupe}
        idleHint={
          preset.box ? IDLE_HINTS.withPreset : IDLE_HINTS.withoutPreset
        }
      />
    </section>
  );
};

import { useState } from "react";
import type { StudioEngineClient } from "../services/studioEngineClient";
import type { NormalizedBox } from "../types/studioEngineTypes";
import { isDeepEqual } from "../utils/deepEqual";
import {
  clearReentryBox,
  loadReentryBox,
  saveReentryBox,
} from "../utils/loupePresetStorage";
import { useLoupeSelection, type LoupeSelection } from "./useLoupeSelection";
import type { UseStudioMediaTokenResult } from "./useStudioMediaToken";
import type { StudioPlayback } from "./useStudioPlayback";

interface ReentryPreset {
  box: NormalizedBox | null;
  /** Whether a reload of the page would bring the box back. */
  isStored: boolean;
  /** Whether a box is still stored that the browser has refused to remove. */
  isRemovalFailed: boolean;
}

export interface ReentryLoupe extends LoupeSelection {
  /** Corner of the pool where substitutes enter the water. */
  preset: ReentryPreset;
  /** Keeps the region of the Loupe as that corner; `null` if there is nothing left to store. */
  savePreset: (() => void) | null;
  /** Shows the corner in the frame that the video shows; `null` without a saved one. */
  zoomOnPreset: (() => void) | null;
  /** Forgets the corner, unless the browser refuses that. */
  removePreset: () => void;
}

/**
 * Loupe of the substitution step, which remembers one region per project.
 *
 * Mount the component anew (`key`) for another project.
 */
export function useReentryLoupe(
  client: StudioEngineClient,
  projectId: string,
  access: UseStudioMediaTokenResult,
  playback: StudioPlayback,
): ReentryLoupe {
  const selection = useLoupeSelection(client, projectId, access, playback);
  const [preset, setPreset] = useState<ReentryPreset>(() => ({
    box: loadReentryBox(projectId),
    isStored: true,
    isRemovalFailed: false,
  }));
  const { loupe } = selection;
  const { box: savedBox } = preset;
  const shownBox = loupe.region?.box ?? null;
  const canSave =
    shownBox !== null &&
    (!preset.isStored || !isDeepEqual(shownBox, savedBox));

  return {
    ...selection,
    preset,
    savePreset: canSave
      ? () => {
          const isStored = saveReentryBox(projectId, shownBox);
          setPreset((current) => ({
            box: shownBox,
            isStored,
            // Only a new box replaces the one that could not be removed.
            isRemovalFailed: current.isRemovalFailed && !isStored,
          }));
        }
      : null,
    zoomOnPreset: savedBox && (() => loupe.capture(savedBox)),
    removePreset: () => {
      const isRemoved = clearReentryBox(projectId);
      setPreset((current) =>
        isRemoved
          ? { box: null, isStored: true, isRemovalFailed: false }
          : { ...current, isRemovalFailed: true },
      );
    },
  };
}

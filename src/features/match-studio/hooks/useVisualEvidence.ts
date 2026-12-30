import { useState } from "react";
import type { StudioEngineClient } from "../services/studioEngineClient";
import type {
  NormalizedBox,
  StudioDraftEvent,
} from "../types/studioEngineTypes";
import { getActorLoupeBox, type ActorSighting } from "../utils/frameGeometry";
import { useLoupeSelection, type LoupeSelection } from "./useLoupeSelection";
import type { UseStudioMediaTokenResult } from "./useStudioMediaToken";
import type { StudioPlayback } from "./useStudioPlayback";

export type EvidenceTab = "loupe" | "crop_sheet" | "retry_crop_sheet";

export interface VisualEvidence extends LoupeSelection {
  tab: EvidenceTab;
  selectTab: (tab: EvidenceTab) => void;
  /** Shows a region of the frame that the video shows. */
  captureArea: (box: NormalizedBox) => void;
  /** Shows the player of the selected event; `null` if the analysis has not seen anybody. */
  zoomOnActor: (() => void) | null;
}

export interface VisualEvidenceInput {
  client: StudioEngineClient;
  projectId: string;
  access: UseStudioMediaTokenResult;
  playback: StudioPlayback;
  event: StudioDraftEvent | null;
  sighting: ActorSighting | null;
}

const hasTab = (event: StudioDraftEvent | null, tab: EvidenceTab): boolean => {
  if (tab === "loupe") return true;
  return tab === "crop_sheet"
    ? event?.hasCropSheet === true
    : event?.hasRetryCropSheet === true;
};

/** Everything that helps to read a cap: the original video and the crops of the analysis. */
export function useVisualEvidence({
  client,
  projectId,
  access,
  playback,
  event,
  sighting,
}: VisualEvidenceInput): VisualEvidence {
  const selection = useLoupeSelection(client, projectId, access, playback);
  const [tab, setTab] = useState<EvidenceTab>("loupe");

  const capture = (box: NormalizedBox, videoTimeSec?: number) => {
    setTab("loupe");
    selection.loupe.capture(box, videoTimeSec);
  };

  return {
    ...selection,
    // The choice is kept for the next event that has such crops.
    tab: hasTab(event, tab) ? tab : "loupe",
    selectTab: setTab,
    captureArea: (box) => capture(box),
    zoomOnActor:
      sighting &&
      (() => {
        // The player is only in the box at the moment of the analysis.
        playback.seek(sighting.videoTimeSec);
        capture(getActorLoupeBox(sighting.box), sighting.videoTimeSec);
      }),
  };
}

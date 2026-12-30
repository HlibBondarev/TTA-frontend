import React from "react";
import { LoadingState } from "../../tournaments/components/TournamentStatus";
import { useMediaRecovery } from "../hooks/useMediaRecovery";
import type { UseStudioMediaTokenResult } from "../hooks/useStudioMediaToken";
import type { EvidenceTab, VisualEvidence } from "../hooks/useVisualEvidence";
import type { StudioEngineClient } from "../services/studioEngineClient";
import type { StudioDraftEvent } from "../types/studioEngineTypes";
import { LoupeToolbar, LoupeViewer } from "./LoupeViewer";
import {
  StudioButton,
  StudioNotice,
  StudioPanel,
  StudioToggleGroup,
} from "./StudioControls";

const IDLE_HINT =
  "Zoom on the actor of the selected event, or select an area of the paused video, to see it in the resolution of the camera.";

interface CropSheetProps {
  client: StudioEngineClient;
  projectId: string;
  access: UseStudioMediaTokenResult;
  eventId: string;
  /** Whether to show the crops of the second attempt. */
  isRetry: boolean;
}

/** Cap crops of an event; mount it anew (`key`) for other crops. */
const CropSheet: React.FC<CropSheetProps> = ({
  client,
  projectId,
  access,
  eventId,
  isRetry,
}) => {
  const { token, hasFailed, reportRefusal, restart } = useMediaRecovery(access);
  if (hasFailed) {
    return (
      <StudioNotice
        tone="error"
        actions={<StudioButton onClick={restart}>Reload Crops</StudioButton>}
      >
        The cap crops cannot be loaded. Check that the local engine is running.
      </StudioNotice>
    );
  }
  if (!token) return <LoadingState message="Loading cap crops…" />;
  return (
    <img
      src={client.getCropSheetUrl(projectId, eventId, token, { retry: isRetry })}
      alt={isRetry ? "Cap crops of the second attempt" : "Cap crops"}
      onError={reportRefusal}
      className="max-h-96 w-full rounded-xl border border-gray-800 bg-black object-contain"
    />
  );
};

export interface EvidencePanelProps
  extends Pick<CropSheetProps, "client" | "projectId" | "access"> {
  evidence: VisualEvidence;
  event: StudioDraftEvent | null;
}

/** Pictures that show who performed the selected event. */
export const EvidencePanel: React.FC<EvidencePanelProps> = ({
  evidence,
  event,
  ...media
}) => {
  const { tab, selectTab } = evidence;
  const tabs: { value: EvidenceTab; label: string; isDisabled?: boolean }[] = [
    { value: "loupe", label: "Native 4K/6.2K Loupe" },
    {
      value: "crop_sheet",
      label: "Cap Crop Sheet",
      isDisabled: !event?.hasCropSheet,
    },
    {
      value: "retry_crop_sheet",
      label: "Retry Crop Sheet",
      isDisabled: !event?.hasRetryCropSheet,
    },
  ];
  return (
    <StudioPanel title="Visual Evidence">
      <StudioToggleGroup
        label="Kind of evidence"
        options={tabs}
        value={tab}
        onChange={selectTab}
      />
      {tab === "loupe" || !event ? (
        <div className="space-y-3">
          <LoupeToolbar
            selection={evidence}
            zoomLabel="Zoom on Actor"
            onZoom={evidence.zoomOnActor}
          />
          <LoupeViewer loupe={evidence.loupe} idleHint={IDLE_HINT} />
        </div>
      ) : (
        <CropSheet
          key={`${event.id}/${tab}`}
          {...media}
          eventId={event.id}
          isRetry={tab === "retry_crop_sheet"}
        />
      )}
    </StudioPanel>
  );
};

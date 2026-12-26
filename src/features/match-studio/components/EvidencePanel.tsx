import React, { useState } from "react";
import { LoadingState } from "../../tournaments/components/TournamentStatus";
import { useMediaRecovery } from "../hooks/useMediaRecovery";
import type { LoupeImage, NativeLoupe } from "../hooks/useNativeLoupe";
import type { UseStudioMediaTokenResult } from "../hooks/useStudioMediaToken";
import type { EvidenceTab, VisualEvidence } from "../hooks/useVisualEvidence";
import type { StudioEngineClient } from "../services/studioEngineClient";
import type { StudioDraftEvent } from "../types/studioEngineTypes";
import { formatVideoTime } from "../utils/videoTimeUtils";
import {
  StudioButton,
  StudioNotice,
  StudioPanel,
  StudioToggleGroup,
} from "./StudioControls";

const PAUSE_HINT = "Pause video to use 4K/6.2K Loupe";
const OFFSET_DECIMALS = 3;

type LoupeZoom = "1x" | "2x";
/** The whole image fits into its frame, or is twice as large and can be scrolled. */
const ZOOM_CLASSES: Readonly<Record<LoupeZoom, string>> = {
  "1x": "size-full",
  "2x": "h-[200%] w-[200%] max-w-none",
};
const ZOOM_OPTIONS: readonly { value: LoupeZoom; label: string }[] = [
  { value: "1x", label: "1x" },
  { value: "2x", label: "2x" },
];

/** Tells where the image comes from, e.g. `768×432 px at 1536, 864 · P1 · clip time 0:12.5`. */
const describeImage = ({
  nativeCropRect,
  periodNumber,
  sourceOffsetSec,
}: LoupeImage): string => {
  const details: string[] = [];
  if (nativeCropRect) {
    const [x, y, width, height] = nativeCropRect;
    details.push(`${width}×${height} native px at ${x}, ${y}`);
  }
  if (periodNumber !== null) details.push(`P${periodNumber}`);
  if (sourceOffsetSec !== null) {
    details.push(`${sourceOffsetSec.toFixed(OFFSET_DECIMALS)} s of the clip`);
  }
  return details.join(" · ");
};

/** The player that the reviewer looks for is in the middle of the image. */
const showCenter = (frame: HTMLDivElement | null): void => {
  if (!frame) return;
  frame.scrollLeft = (frame.scrollWidth - frame.clientWidth) / 2;
  frame.scrollTop = (frame.scrollHeight - frame.clientHeight) / 2;
};

const LoupeImageView: React.FC<{ image: LoupeImage; videoTimeSec: number }> = ({
  image,
  videoTimeSec,
}) => {
  const [zoom, setZoom] = useState<LoupeZoom>("1x");
  return (
    <figure className="space-y-2">
      <div
        key={zoom}
        ref={showCenter}
        className="h-96 overflow-auto rounded-xl border border-gray-800 bg-black"
      >
        <img
          src={image.url}
          alt={`Original video at ${formatVideoTime(videoTimeSec)}`}
          className={`object-contain ${ZOOM_CLASSES[zoom]}`}
        />
      </div>
      <figcaption className="flex items-center justify-between gap-3 text-[11px] text-gray-400">
        <span>
          {[formatVideoTime(videoTimeSec), describeImage(image)]
            .filter(Boolean)
            .join(" · ")}
        </span>
        <StudioToggleGroup
          label="Loupe zoom"
          options={ZOOM_OPTIONS}
          value={zoom}
          onChange={setZoom}
        />
      </figcaption>
    </figure>
  );
};

const LoupeContent: React.FC<{ loupe: NativeLoupe }> = ({ loupe }) => {
  const { status, image, region, errorMessage, isAvailable } = loupe;
  if (status === "loading") {
    return <LoadingState message="Reading the original video…" />;
  }
  if (status === "failed") {
    return (
      <StudioNotice
        tone="error"
        actions={
          <StudioButton disabled={!isAvailable} onClick={loupe.retry}>
            Try Again
          </StudioButton>
        }
      >
        {errorMessage}
      </StudioNotice>
    );
  }
  if (image && region) {
    return <LoupeImageView image={image} videoTimeSec={region.videoTimeSec} />;
  }
  return (
    <p className="text-xs text-gray-400">
      Zoom on the actor of the selected event, or select an area of the paused
      video, to see it in the resolution of the camera.
    </p>
  );
};

const LoupeView: React.FC<{ evidence: VisualEvidence }> = ({ evidence }) => {
  const { loupe, isSelecting, zoomOnActor, toggleSelecting } = evidence;
  const isDisabled = !loupe.isAvailable;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <StudioButton
          disabled={isDisabled || !zoomOnActor}
          onClick={() => zoomOnActor?.()}
        >
          Zoom on Actor
        </StudioButton>
        <StudioButton
          variant={isSelecting ? "primary" : "secondary"}
          aria-pressed={isSelecting}
          disabled={isDisabled}
          onClick={toggleSelecting}
        >
          Select Loupe Area
        </StudioButton>
        {isDisabled && (
          <span className="text-[11px] font-bold text-amber-300">
            {PAUSE_HINT}
          </span>
        )}
      </div>
      <LoupeContent loupe={loupe} />
    </div>
  );
};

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
        <LoupeView evidence={evidence} />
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

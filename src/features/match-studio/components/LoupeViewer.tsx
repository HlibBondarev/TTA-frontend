import React, { useState } from "react";
import { LoadingState } from "../../tournaments/components/TournamentStatus";
import type { LoupeSelection } from "../hooks/useLoupeSelection";
import type { LoupeImage, NativeLoupe } from "../hooks/useNativeLoupe";
import { formatVideoTime } from "../utils/videoTimeUtils";
import { StudioButton, StudioNotice, StudioToggleGroup } from "./StudioControls";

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

export interface LoupeViewerProps {
  loupe: NativeLoupe;
  /** Shown while nothing is enlarged. */
  idleHint: string;
}

/** Region of the original video, or why it cannot be shown. */
export const LoupeViewer: React.FC<LoupeViewerProps> = ({
  loupe,
  idleHint,
}) => {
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
  return <p className="text-xs text-gray-400">{idleHint}</p>;
};

export interface LoupeToolbarProps {
  selection: LoupeSelection;
  /** Shortcut to a region that is known already; it stands first. */
  zoomLabel: string;
  /** `null` if there is no such region. */
  onZoom: (() => void) | null;
  /** Further buttons of a step. */
  children?: React.ReactNode;
}

/** Chooses what the Loupe shows, which needs a paused video. */
export const LoupeToolbar: React.FC<LoupeToolbarProps> = ({
  selection,
  zoomLabel,
  onZoom,
  children,
}) => {
  const { loupe, isSelecting, toggleSelecting } = selection;
  const isDisabled = !loupe.isAvailable;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <StudioButton
        disabled={isDisabled || !onZoom}
        onClick={() => onZoom?.()}
      >
        {zoomLabel}
      </StudioButton>
      <StudioButton
        variant={isSelecting ? "primary" : "secondary"}
        aria-pressed={isSelecting}
        disabled={isDisabled}
        onClick={toggleSelecting}
      >
        Select Loupe Area
      </StudioButton>
      {children}
      {isDisabled && (
        <span className="text-[11px] font-bold text-amber-300">
          {PAUSE_HINT}
        </span>
      )}
    </div>
  );
};

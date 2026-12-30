import React, { useRef, useState } from "react";
import type { NormalizedBox } from "../types/studioEngineTypes";
import {
  getSelectedBox,
  toFramePoint,
  type FramePoint,
  type FrameSize,
} from "../utils/frameGeometry";

const FRAME_CENTER: FramePoint = { x: 0.5, y: 0.5 };
const PRIMARY_BUTTON = 0;
const PERCENT = 100;

const toPercent = (value: number): string => `${value * PERCENT}%`;

const FrameBox: React.FC<{
  box: NormalizedBox;
  className: string;
  isDashed?: boolean;
}> = ({ box, className, isDashed = false }) => (
  <rect
    x={toPercent(box.x)}
    y={toPercent(box.y)}
    width={toPercent(box.w)}
    height={toPercent(box.h)}
    className={className}
    fill="none"
    strokeWidth={2}
    strokeDasharray={isDashed ? "6 4" : undefined}
    vectorEffect="non-scaling-stroke"
  />
);

interface Drag {
  start: FramePoint;
  end: FramePoint;
}

export interface FrameOverlayProps {
  frame: FrameSize;
  /** Player of the selected event, if the step has one. */
  actorBox?: NormalizedBox | null;
  /** Whether the video shows the moment at which the player was in the box. */
  isActorShown?: boolean;
  /** Region that the Loupe shows or loads. */
  loupeBox: NormalizedBox | null;
  /** Whether the mouse selects a region for the Loupe. */
  isSelecting: boolean;
  onSelect: (box: NormalizedBox) => void;
}

/**
 * Boxes on the frame of the paused or playing video. They let the mouse through, except while a
 * region is selected; even then the controls at the bottom of the video stay free.
 */
export const FrameOverlay: React.FC<FrameOverlayProps> = ({
  frame,
  actorBox = null,
  isActorShown = false,
  loupeBox,
  isSelecting,
  onSelect,
}) => {
  const frameRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  // The selection may end in the middle of a drag, whose box must not come back with the next one.
  if (!isSelecting && drag) setDrag(null);
  const shownBox = drag ? getSelectedBox(drag.start, drag.end) : loupeBox;

  const readPoint = (event: React.PointerEvent): FramePoint =>
    frameRef.current
      ? toFramePoint(event, frameRef.current.getBoundingClientRect(), frame)
      : FRAME_CENTER;

  const startDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button !== PRIMARY_BUTTON) return;
    // The drag may leave the video, so all of its moves are sent to this button.
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const point = readPoint(event);
    setDrag({ start: point, end: point });
  };
  const moveDrag = (event: React.PointerEvent) => {
    if (drag) setDrag({ ...drag, end: readPoint(event) });
  };
  const endDrag = (event: React.PointerEvent) => {
    if (!drag) return;
    setDrag(null);
    onSelect(getSelectedBox(drag.start, readPoint(event)));
  };
  /** The keyboard cannot point at anything, so it selects the middle of the frame. */
  const selectCenter = (event: React.MouseEvent) => {
    if (event.detail === 0) onSelect(getSelectedBox(FRAME_CENTER, FRAME_CENTER));
  };

  return (
    <>
      <svg
        ref={frameRef}
        aria-hidden="true"
        viewBox={`0 0 ${frame.width} ${frame.height}`}
        className="pointer-events-none absolute inset-0 size-full"
      >
        {actorBox && (
          <FrameBox
            box={actorBox}
            className="stroke-emerald-400"
            isDashed={!isActorShown}
          />
        )}
        {shownBox && <FrameBox box={shownBox} className="stroke-amber-400" />}
      </svg>
      {isSelecting && (
        <button
          type="button"
          aria-label="Loupe area on the video"
          title="Click or drag over the region to enlarge"
          className="absolute inset-x-0 top-0 bottom-16 cursor-crosshair touch-none"
          onPointerDown={startDrag}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={() => setDrag(null)}
          onClick={selectCenter}
        />
      )}
    </>
  );
};

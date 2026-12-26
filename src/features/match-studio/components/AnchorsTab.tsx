import React, { useState } from "react";
import type { FinalReview } from "../hooks/useFinalReview";
import type {
  StudioDraftTimeAnchor,
  TimeAnchorType,
} from "../types/studioEngineTypes";
import {
  addAnchor,
  assignAnchorMoment,
  createManualAnchor,
  deleteAnchor,
  editAnchor,
  type ReviewContent,
} from "../utils/reviewEditUtils";
import { formatStage } from "../utils/studioFormatUtils";
import { formatVideoTime } from "../utils/videoTimeUtils";
import { StudioBadge, StudioButton, StudioSelect } from "./StudioControls";

const ANCHOR_LABELS: Readonly<Record<TimeAnchorType, string>> = {
  PeriodStart: "Period Start",
  PeriodEnd: "Period End",
  StoppageStart: "Stoppage Start",
  StoppageEnd: "Stoppage End",
};
const ANCHOR_OPTIONS = Object.entries(ANCHOR_LABELS).map(([value, label]) => ({
  value,
  label,
}));

const isAnchorType = (value: string): value is TimeAnchorType =>
  value in ANCHOR_LABELS;

const describeAnchor = ({
  periodNumber,
  type,
}: StudioDraftTimeAnchor): string => `P${periodNumber} ${ANCHOR_LABELS[type]}`;

interface AnchorRowProps {
  anchor: StudioDraftTimeAnchor;
  /** Whether the video shows the period of the anchor. */
  isMovable: boolean;
  onSeek: () => void;
  onUseVideoTime: () => void;
  onConfirm: () => void;
  onDelete: () => void;
}

const AnchorRow: React.FC<AnchorRowProps> = ({
  anchor,
  isMovable,
  onSeek,
  onUseVideoTime,
  onConfirm,
  onDelete,
}) => (
  <li
    aria-label={`${describeAnchor(anchor)} at ${formatVideoTime(anchor.videoTimeSec)}`}
    className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-800 bg-gray-950/60 px-2 py-1 text-xs text-gray-100"
  >
    <StudioButton
      className="font-mono"
      title="Show this moment"
      onClick={onSeek}
    >
      {formatVideoTime(anchor.videoTimeSec)}
    </StudioButton>
    <span className="font-bold">{describeAnchor(anchor)}</span>
    {anchor.stoppageReason && (
      <StudioBadge>{formatStage(anchor.stoppageReason)}</StudioBadge>
    )}
    {anchor.needsReview && (
      <StudioBadge tone="warning">Needs Review</StudioBadge>
    )}
    <span className="ml-auto flex gap-1">
      {anchor.needsReview && (
        <StudioButton onClick={onConfirm}>Confirm</StudioButton>
      )}
      <StudioButton
        disabled={!isMovable}
        title={
          isMovable ? undefined : `Show P${anchor.periodNumber} in the video first`
        }
        onClick={onUseVideoTime}
      >
        Use Video Time
      </StudioButton>
      <StudioButton variant="danger" onClick={onDelete}>
        Delete
      </StudioButton>
    </span>
  </li>
);

export interface AnchorsTabProps {
  review: FinalReview;
  onEdit: (
    label: string,
    change: (content: ReviewContent) => ReviewContent,
  ) => void;
}

/** Borders of the periods and stoppages, from which TTA computes the clean time. */
export const AnchorsTab: React.FC<AnchorsTabProps> = ({ review, onEdit }) => {
  const { draft, playback, periodNumber, readMoment } = review;
  const [newType, setNewType] = useState<TimeAnchorType>("StoppageStart");
  const anchors = draft.timeAnchors.toSorted(
    (a, b) =>
      a.periodNumber - b.periodNumber || a.videoTimeSec - b.videoTimeSec,
  );

  const add = () => {
    const anchor = createManualAnchor(newType, readMoment());
    onEdit(`Add ${describeAnchor(anchor)}`, (content) =>
      addAnchor(content, anchor),
    );
  };
  const moveToVideoTime = (anchor: StudioDraftTimeAnchor) => {
    const moment = readMoment();
    // The video may have entered another period since its position was shown.
    if (moment.periodNumber !== anchor.periodNumber) return;
    onEdit(`Time of ${describeAnchor(anchor)}`, (content) =>
      editAnchor(content, anchor.id, assignAnchorMoment(moment)),
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex items-end gap-2">
        <StudioSelect
          label="New anchor"
          value={newType}
          options={ANCHOR_OPTIONS}
          onChange={(type) => {
            if (isAnchorType(type)) setNewType(type);
          }}
        />
        <StudioButton onClick={add}>
          {`+ Add Anchor at P${periodNumber} ${formatVideoTime(playback.currentSec)}`}
        </StudioButton>
      </div>
      {anchors.length === 0 ? (
        <p className="text-xs text-gray-400">
          The match has no time anchors yet.
        </p>
      ) : (
        <ol
          aria-label="Time anchors"
          className="max-h-136 space-y-1 overflow-y-auto pr-1"
        >
          {anchors.map((anchor) => (
            <AnchorRow
              key={anchor.id}
              anchor={anchor}
              isMovable={anchor.periodNumber === periodNumber}
              onSeek={() => playback.seek(anchor.videoTimeSec)}
              onUseVideoTime={() => moveToVideoTime(anchor)}
              onConfirm={() =>
                onEdit(`Confirm ${describeAnchor(anchor)}`, (content) =>
                  editAnchor(content, anchor.id, { needsReview: false }),
                )
              }
              onDelete={() =>
                onEdit(`Delete ${describeAnchor(anchor)}`, (content) =>
                  deleteAnchor(content, anchor.id),
                )
              }
            />
          ))}
        </ol>
      )}
    </div>
  );
};

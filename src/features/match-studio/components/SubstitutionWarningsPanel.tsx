import React from "react";
import type {
  OffCameraSubstitutionReason,
  OffCameraSubstitutionWarning,
  VisualSubstitutionHint,
} from "../types/studioEngineTypes";
import { getWarningSeekSec } from "../utils/deadTimeSkipUtils";
import { SIDE_LABELS } from "../utils/lineupUtils";
import { PROTOCOL_ACTIONS } from "../utils/protocolConstants";
import { formatVideoTime } from "../utils/videoTimeUtils";
import {
  StudioBadge,
  StudioButton,
  StudioPanel,
  type StudioTone,
} from "./StudioControls";

const PERCENT = 100;

const REASON_VIEWS: Readonly<
  Record<OffCameraSubstitutionReason, { label: string; tone: StudioTone }>
> = {
  ON_BENCH: { label: "On bench", tone: "warning" },
  EXCLUDED: { label: "Excluded", tone: "warning" },
  DISQUALIFIED: { label: "Disqualified", tone: "error" },
};

const ACTION_LABELS: ReadonlyMap<string, string> = new Map(
  PROTOCOL_ACTIONS.map(({ code, label }) => [code, label]),
);

const formatConfidence = ({ capConfidence }: VisualSubstitutionHint): string =>
  `Visual · ${Math.round(capConfidence * PERCENT)}%`;

interface SightingRowProps {
  sighting: OffCameraSubstitutionWarning | VisualSubstitutionHint;
  badge: { label: string; tone: StudioTone };
  /** What the player did. */
  action: string;
  onSeek: (timeSec: number) => void;
}

/** An action of a player who should not have been in the water at that moment. */
const SightingRow: React.FC<SightingRowProps> = ({
  sighting,
  badge,
  action,
  onSeek,
}) => {
  const { teamSide, capNumber, periodNumber, videoTimeSec, message } = sighting;
  return (
    <li
      title={message}
      className="flex items-center gap-2 rounded-lg border border-gray-800 bg-gray-950/60 px-2 py-1 text-xs text-gray-100"
    >
      <StudioBadge tone={badge.tone}>{badge.label}</StudioBadge>
      <span className="flex-1">
        {[
          `${SIDE_LABELS[teamSide]} #${capNumber}`,
          action,
          `P${periodNumber} ${formatVideoTime(videoTimeSec)}`,
        ].join(" · ")}
      </span>
      <StudioButton onClick={() => onSeek(getWarningSeekSec(sighting))}>
        Seek −3s
      </StudioButton>
    </li>
  );
};

export interface SubstitutionWarningsPanelProps {
  warnings: readonly OffCameraSubstitutionWarning[];
  /** Players seen in the video while they are on the bench. */
  visualHints: readonly VisualSubstitutionHint[];
  onSeek: (timeSec: number) => void;
}

/**
 * Events whose player was not in the water, so a substitution is missing. The protocol is always
 * right about that; what the video shows is only a hint, so it stands apart.
 */
export const SubstitutionWarningsPanel: React.FC<
  SubstitutionWarningsPanelProps
> = ({ warnings, visualHints, onSeek }) => (
  <div className="space-y-4">
    <StudioPanel
      title={`Missed Substitutions (${warnings.length})`}
      description="The protocol names a player who was not in the water. Every correction is checked at once."
    >
      {warnings.length === 0 ? (
        <p className="text-xs text-gray-400">
          No contradictions between the protocol and the entered players.
        </p>
      ) : (
        <ul className="max-h-80 space-y-1 overflow-y-auto">
          {warnings.map((warning) => (
            <SightingRow
              key={warning.eventId}
              sighting={warning}
              badge={REASON_VIEWS[warning.reason]}
              action={
                ACTION_LABELS.get(warning.actionCode) ?? warning.actionCode
              }
              onSeek={onSeek}
            />
          ))}
        </ul>
      )}
    </StudioPanel>
    {visualHints.length > 0 && (
      <StudioPanel
        title={`Seen in Video While on Bench (${visualHints.length})`}
        description="Only hints: the video analysis has read the cap of a player who is on the bench. They never prevent publishing."
      >
        <ul className="max-h-80 space-y-1 overflow-y-auto">
          {visualHints.map((hint) => (
            <SightingRow
              key={hint.eventId}
              sighting={hint}
              badge={{ label: formatConfidence(hint), tone: "info" }}
              action={hint.eventName}
              onSeek={onSeek}
            />
          ))}
        </ul>
      </StudioPanel>
    )}
  </div>
);

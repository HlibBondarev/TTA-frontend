import React from "react";
import type {
  OffCameraSubstitutionReason,
  OffCameraSubstitutionWarning,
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

export interface SubstitutionWarningsPanelProps {
  warnings: readonly OffCameraSubstitutionWarning[];
  onSeek: (timeSec: number) => void;
}

/** Events of the protocol whose player was not in the water, so a substitution is missing. */
export const SubstitutionWarningsPanel: React.FC<
  SubstitutionWarningsPanelProps
> = ({ warnings, onSeek }) => (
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
        {warnings.map((warning) => {
          const { label, tone } = REASON_VIEWS[warning.reason];
          return (
            <li
              key={warning.eventId}
              title={warning.message}
              className="flex items-center gap-2 rounded-lg border border-gray-800 bg-gray-950/60 px-2 py-1 text-xs text-gray-100"
            >
              <StudioBadge tone={tone}>{label}</StudioBadge>
              <span className="flex-1">
                {[
                  `${SIDE_LABELS[warning.teamSide]} #${warning.capNumber}`,
                  ACTION_LABELS.get(warning.actionCode) ?? warning.actionCode,
                  `P${warning.periodNumber} ${formatVideoTime(warning.videoTimeSec)}`,
                ].join(" · ")}
              </span>
              <StudioButton onClick={() => onSeek(getWarningSeekSec(warning))}>
                Seek −3s
              </StudioButton>
            </li>
          );
        })}
      </ul>
    )}
  </StudioPanel>
);

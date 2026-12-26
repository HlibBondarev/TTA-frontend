import React from "react";
import { describeEntry } from "../hooks/useSubstitutionEditor";
import type { MatchTimeline } from "../hooks/useMatchTimeline";
import { getSubstitutionLog } from "../utils/presenceTimelineUtils";
import { createTeamBoard, type TeamBoard } from "../utils/teamBoardUtils";
import { formatVideoTime } from "../utils/videoTimeUtils";
import { StudioBadge, StudioButton } from "./StudioControls";

interface SubstitutionLine {
  id: string;
  timeSec: number;
  teamName: string;
  text: string;
}

/** The boards show the start of a period, so the players in the water are its starters. */
const describeStarters = ({ hasLineup, players }: TeamBoard): string => {
  if (!hasLineup) return "No players entered";
  const caps = players
    .filter(({ isInWater }) => isInWater)
    .map(({ capNumber }) => `#${capNumber}`);
  return `Starts with ${caps.join(" ") || "nobody"}`;
};

const getLines = (board: TeamBoard): SubstitutionLine[] => [
  {
    id: `${board.side}-starters`,
    timeSec: board.timeSec,
    teamName: board.teamName,
    text: describeStarters(board),
  },
  ...getSubstitutionLog(board.scope).map((entry) => ({
    id: entry.id,
    timeSec: entry.timeSec,
    teamName: board.teamName,
    text: describeEntry(board, entry),
  })),
];

export interface SubstitutionsTabProps {
  timeline: MatchTimeline;
  onSeek: (timeSec: number) => void;
  /** Opens the step in which the players are entered. */
  onEdit: () => void;
}

/** Who was in the water, as it was entered in Step 3. */
export const SubstitutionsTab: React.FC<SubstitutionsTabProps> = ({
  timeline,
  onSeek,
  onEdit,
}) => {
  const { periods, sides, source } = timeline;
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-gray-400">
          These players are published together with the events.
        </p>
        <StudioButton onClick={onEdit}>Edit in Step 3</StudioButton>
      </div>
      <div className="max-h-136 space-y-3 overflow-y-auto pr-1">
        {periods.map((period) => (
          <section
            key={period.periodNumber}
            aria-label={`Substitutions of period ${period.periodNumber}`}
          >
            <h3 className="mb-1 text-xs font-bold text-gray-200">
              {`Period ${period.periodNumber}`}
            </h3>
            <ol className="space-y-1">
              {sides
                .flatMap((side) =>
                  getLines(
                    createTeamBoard(source, side, period, period.startSec),
                  ),
                )
                .toSorted((a, b) => a.timeSec - b.timeSec)
                .map(({ id, timeSec, teamName, text }) => (
                  <li
                    key={id}
                    className="flex items-center gap-2 text-xs text-gray-100"
                  >
                    <StudioButton
                      className="font-mono"
                      title="Show this moment"
                      onClick={() => onSeek(timeSec)}
                    >
                      {formatVideoTime(timeSec)}
                    </StudioButton>
                    <StudioBadge>{teamName}</StudioBadge>
                    <span>{text}</span>
                  </li>
                ))}
            </ol>
          </section>
        ))}
      </div>
    </div>
  );
};

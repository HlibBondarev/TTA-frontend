import React from "react";
import type {
  CapColor,
  CapColorSource,
  ProtocolCapColorMapping,
  ProtocolParseResponse,
  ProtocolTeamScoreSummary,
  ProtocolUnplacedRosterHint,
  StudioSnapshot,
  TeamSide,
} from "../types/studioEngineTypes";
import { formatPlayerName } from "../../tournaments/utils/tournamentHelpers";
import { indexPlayers } from "../utils/lineupUtils";
import { CAP_COLORS } from "../utils/protocolConstants";
import { formatColor } from "../utils/protocolSheet";
import { getSideOfColor } from "../utils/protocolTimelineUtils";
import { HeaderCell, StudioButton, StudioNotice } from "./StudioControls";

const SOURCE_LABELS: Readonly<Record<CapColorSource, string>> = {
  hint: "Confirmed by you.",
  team_name_match: "Recognized by the team names.",
  roster_name_match: "Recognized by the player names.",
  default_home_white: "Only assumed: please check it.",
};

const getTeamName = (
  snapshot: StudioSnapshot,
  mapping: ProtocolCapColorMapping,
  color: CapColor,
): string => {
  const side: TeamSide = getSideOfColor(mapping, color) ?? "home";
  return snapshot.teams[side].name;
};

export interface CapColorBannerProps {
  mapping: ProtocolCapColorMapping;
  snapshot: StudioSnapshot;
  isLocked: boolean;
  onSwap: () => void;
  onConfirm: () => void;
}

/** Shows which team wore which caps and corrects it without another scan. */
export const CapColorBanner: React.FC<CapColorBannerProps> = ({
  mapping,
  snapshot,
  isLocked,
  onSwap,
  onConfirm,
}) => {
  const isAssumed = mapping.source === "default_home_white";
  const teams = CAP_COLORS.map(
    (color) => `${formatColor(color)}: ${getTeamName(snapshot, mapping, color)}`,
  ).join(" · ");
  return (
    <StudioNotice
      tone={isAssumed ? "warning" : "info"}
      actions={
        <>
          {isAssumed && (
            <StudioButton disabled={isLocked} onClick={onConfirm}>
              Confirm Colors
            </StudioButton>
          )}
          <StudioButton disabled={isLocked} onClick={onSwap}>
            Swap White / Blue
          </StudioButton>
        </>
      }
    >
      <strong>{teams}</strong>
      {` ${SOURCE_LABELS[mapping.source]}`}
    </StudioNotice>
  );
};

const formatCell = (value: number | null | undefined): string =>
  value === null || value === undefined ? "–" : String(value);

interface ScoreRowProps {
  label: string;
  periods: readonly number[];
  summary: ProtocolTeamScoreSummary;
}

const ScoreRow: React.FC<ScoreRowProps> = ({ label, periods, summary }) => (
  <tr className="border-t border-gray-800 text-xs text-gray-200">
    <th scope="row" className="px-2 py-1.5 text-left font-bold">
      {label}
    </th>
    {periods.map((period) => (
      <td key={period} className="px-2 py-1.5">
        {formatCell(summary.goalsByPeriod[period - 1])}
      </td>
    ))}
    <td className="px-2 py-1.5">{formatCell(summary.shootoutGoals)}</td>
    <td className="px-2 py-1.5 font-black">{formatCell(summary.totalGoals)}</td>
    <td className="px-2 py-1.5">{summary.timeoutPeriods.join(", ") || "–"}</td>
  </tr>
);

export interface ProtocolViewProps {
  protocol: ProtocolParseResponse;
  snapshot: StudioSnapshot;
}

/** Result table of the sheet, exactly as Gemini read it. */
export const ScoreSummaryTable: React.FC<ProtocolViewProps> = ({
  protocol,
  snapshot,
}) => {
  const periods = Array.from(
    { length: snapshot.sportConfiguration.periodsCount },
    (_, index) => index + 1,
  );
  return (
    <div className="overflow-x-auto rounded-xl border border-gray-800">
      <table className="w-full border-collapse">
        <caption className="px-2 py-1.5 text-left text-xs font-bold text-gray-200">
          Score summary (РЕЗУЛЬТАТ)
        </caption>
        <thead>
          <tr>
            <HeaderCell>Team</HeaderCell>
            {periods.map((period) => (
              <HeaderCell key={period}>{`Period ${period}`}</HeaderCell>
            ))}
            <HeaderCell>Shootout</HeaderCell>
            <HeaderCell>Total</HeaderCell>
            <HeaderCell>Timeouts in periods</HeaderCell>
          </tr>
        </thead>
        <tbody>
          {CAP_COLORS.map((color) => (
            <ScoreRow
              key={color}
              label={`${formatColor(color)} · ${getTeamName(snapshot, protocol.capColorMapping, color)}`}
              periods={periods}
              summary={protocol.scoreSummary[color]}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
};

export interface RosterHintsBannerProps {
  hints: readonly ProtocolUnplacedRosterHint[];
  snapshot: StudioSnapshot;
}

/** Lists fouls that the secretary marked on the roster but not on the timeline. */
export const RosterHintsBanner: React.FC<RosterHintsBannerProps> = ({
  hints,
  snapshot,
}) => {
  if (hints.length === 0) return null;
  const players = indexPlayers(snapshot);
  return (
    <section
      aria-label="Roster fouls without a timeline row"
      className="space-y-1 rounded-xl border border-amber-700 bg-amber-950/50 p-3 text-xs text-amber-100"
    >
      <p className="font-bold">
        Some fouls are only marked on the roster. The video analysis will search
        for them.
      </p>
      <ul className="list-disc space-y-0.5 pl-4">
        {hints.map(({ capColor, capNumber, matchLineupId, reason }) => {
          const player = players.get(matchLineupId ?? "");
          return (
            <li key={`${capColor}-${capNumber}`}>
              {player ? `${reason} ${formatPlayerName(player)}.` : reason}
            </li>
          );
        })}
      </ul>
    </section>
  );
};

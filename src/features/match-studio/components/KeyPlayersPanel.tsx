import React from "react";
import type {
  StudioGoalkeepersByPeriod,
  StudioProject,
  StudioSnapshot,
  TeamSide,
} from "../types/studioEngineTypes";
import {
  applySuggestedGoalkeepers,
  copyFirstPeriodGoalkeepers,
  formatLineupPlayer,
  getGoalkeeper,
  getSortedLineup,
  isGoalkeeper,
  setGoalkeeper,
  SIDE_LABELS,
  suggestGoalkeeper,
  TEAM_SIDES,
} from "../utils/lineupUtils";
import { getClipPeriods } from "../utils/periodClipUtils";
import type { StudioProjectEdits } from "../utils/projectEditUtils";
import {
  StudioButton,
  StudioNotice,
  StudioPanel,
  StudioSelect,
} from "./StudioControls";

type PlayerFilter = "goalkeepers_first" | "by_number";

const getPlayerOptions = (
  snapshot: StudioSnapshot,
  side: TeamSide,
  order: PlayerFilter,
) => {
  const lineup = getSortedLineup(snapshot, side);
  const players =
    order === "goalkeepers_first"
      ? lineup.toSorted(
          (a, b) => Number(isGoalkeeper(b)) - Number(isGoalkeeper(a)),
        )
      : lineup;
  return [
    { value: "", label: lineup.length === 0 ? "No lineup" : "Not set" },
    ...players.map((player) => ({
      value: player.id,
      label: `${formatLineupPlayer(player)}${isGoalkeeper(player) ? " (GK)" : ""}`,
    })),
  ];
};

const hasNoLineup = (snapshot: StudioSnapshot, side: TeamSide): boolean =>
  getSortedLineup(snapshot, side).length === 0;

/** Lists the suggestions for teams with a period that has no goalkeeper yet. */
const describeSuggestions = (
  snapshot: StudioSnapshot,
  goalkeepers: StudioGoalkeepersByPeriod,
  periods: readonly number[],
): string =>
  TEAM_SIDES.flatMap((side) => {
    const player = suggestGoalkeeper(snapshot, side);
    const hasGap = periods.some(
      (period) => getGoalkeeper(goalkeepers, period, side) === null,
    );
    return player && hasGap
      ? [`${SIDE_LABELS[side]} ${formatLineupPlayer(player)}`]
      : [];
  }).join(", ");

const CAPTAIN_FIELD_BY_SIDE: Readonly<
  Record<TeamSide, "homeCaptainLineupId" | "guestCaptainLineupId">
> = { home: "homeCaptainLineupId", guest: "guestCaptainLineupId" };

export interface KeyPlayersPanelProps {
  project: StudioProject;
  onEdit: (changes: StudioProjectEdits) => void;
}

/** Goalkeepers who start each period, including a shootout that has a clip, and the captains. */
export const KeyPlayersPanel: React.FC<KeyPlayersPanelProps> = ({
  project,
  onEdit,
}) => {
  const { studioSnapshot: snapshot, goalkeepersByPeriod } = project;
  const periods = getClipPeriods(
    snapshot.sportConfiguration.periodsCount,
    project.periodClips,
  );
  const suggestions = describeSuggestions(
    snapshot,
    goalkeepersByPeriod,
    periods,
  );
  const hasFirstPeriod = TEAM_SIDES.some(
    (side) => getGoalkeeper(goalkeepersByPeriod, 1, side) !== null,
  );

  return (
    <StudioPanel
      title="Goalkeepers & Captains"
      description="Saves and conceded goals are credited to the goalkeeper who starts the period."
      actions={
        <StudioButton
          disabled={!hasFirstPeriod}
          onClick={() =>
            onEdit({
              goalkeepersByPeriod: copyFirstPeriodGoalkeepers(
                goalkeepersByPeriod,
                periods,
              ),
            })
          }
        >
          Copy Period 1 to all periods
        </StudioButton>
      }
    >
      {suggestions && (
        <StudioNotice
          tone="info"
          actions={
            <StudioButton
              variant="primary"
              onClick={() =>
                onEdit({
                  goalkeepersByPeriod: applySuggestedGoalkeepers(
                    goalkeepersByPeriod,
                    periods,
                    snapshot,
                  ),
                })
              }
            >
              Use Suggested Goalkeepers
            </StudioButton>
          }
        >
          {`Suggested by the goalkeeper position: ${suggestions}.`}
        </StudioNotice>
      )}
      <div className="grid grid-cols-4 gap-3">
        {periods.map((period) => (
          <fieldset
            key={period}
            className="space-y-2 rounded-xl border border-gray-800 p-3"
          >
            <legend className="px-1 text-xs font-bold text-gray-200">
              {`Period ${period}`}
            </legend>
            {TEAM_SIDES.map((side) => (
              <StudioSelect
                key={side}
                label={`${SIDE_LABELS[side]} goalkeeper`}
                value={getGoalkeeper(goalkeepersByPeriod, period, side) ?? ""}
                options={getPlayerOptions(snapshot, side, "goalkeepers_first")}
                disabled={hasNoLineup(snapshot, side)}
                onChange={(lineupId) =>
                  onEdit({
                    goalkeepersByPeriod: setGoalkeeper(
                      goalkeepersByPeriod,
                      period,
                      side,
                      lineupId || null,
                    ),
                  })
                }
              />
            ))}
          </fieldset>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        {TEAM_SIDES.map((side) => (
          <StudioSelect
            key={side}
            label={`${SIDE_LABELS[side]} captain (optional)`}
            value={project[CAPTAIN_FIELD_BY_SIDE[side]] ?? ""}
            options={getPlayerOptions(snapshot, side, "by_number")}
            disabled={hasNoLineup(snapshot, side)}
            onChange={(lineupId) =>
              onEdit({ [CAPTAIN_FIELD_BY_SIDE[side]]: lineupId || null })
            }
          />
        ))}
      </div>
      <p className="text-[11px] text-gray-500">
        A timeout is credited to the captain when no goalkeeper is in the water.
      </p>
    </StudioPanel>
  );
};

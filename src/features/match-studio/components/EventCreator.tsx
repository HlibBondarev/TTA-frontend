import React, { useId, useState } from "react";
import type { FinalReview } from "../hooks/useFinalReview";
import type { StudioDraftEvent, TeamSide } from "../types/studioEngineTypes";
import {
  findTeamRepresentative,
  getActivePlayers,
} from "../utils/attributionUtils";
import {
  getEventLabel,
  isScoringDefinition,
} from "../utils/eventDefinitionRules";
import { createManualEvent } from "../utils/reviewEditUtils";
import { createVideoMoment } from "../utils/rosterStatusUtils";
import { getCapColor, getRosterAt } from "../utils/teamBoardUtils";
import { formatVideoTime } from "../utils/videoTimeUtils";
import { CapPill } from "./CapPill";
import { StudioButton, StudioSelect, StudioToggleGroup } from "./StudioControls";

export interface EventCreatorProps {
  review: FinalReview;
  onAdd: (event: StudioDraftEvent) => void;
  onClose: () => void;
}

/** Adds an event that the analysis has missed, at the moment that the video shows. */
export const EventCreator: React.FC<EventCreatorProps> = ({
  review,
  onAdd,
  onClose,
}) => {
  const { draft, timeline, playback, periodNumber, readMoment } = review;
  const { sides, source } = timeline;
  const { project } = source;
  const { teams, eventDefinitions } = project.studioSnapshot;
  const leadId = useId();
  const [side, setSide] = useState<TeamSide>(sides[0]);
  const [definitionId, setDefinitionId] = useState("");
  const [lineupId, setLineupId] = useState<string | null>(null);
  const [isLeadChosen, setIsLeadChosen] = useState(false);

  const definition = eventDefinitions.find(({ id }) => id === definitionId);
  const isTeamEvent = definition?.isTeamEvent === true;
  const isGoal = isScoringDefinition(definition);
  const isLeadToGoal = isLeadChosen && !isGoal;
  const capColor = getCapColor(draft, side);

  /** Players in the water at a moment, and the one of them who gets the event. */
  const findPlayers = (period: number, videoTimeSec: number) => {
    const roster = getRosterAt(
      source,
      side,
      createVideoMoment(period, videoTimeSec),
    );
    const activePlayers = getActivePlayers(roster);
    return {
      activePlayers,
      player: isTeamEvent
        ? findTeamRepresentative(project, side, period, roster)
        : activePlayers.find((item) => item.lineupId === lineupId),
    };
  };
  const { activePlayers, player: shownPlayer } = findPlayers(
    periodNumber,
    playback.currentSec,
  );

  const add = () => {
    // The video may have moved on since its position was shown, and the player may have left.
    const moment = readMoment();
    const { player } = findPlayers(moment.periodNumber, moment.videoTimeSec);
    if (!definition || !player) return;
    onAdd(
      createManualEvent({
        definition,
        teamSide: side,
        teamId: teams[side].id,
        capColor,
        player,
        isLeadToGoal,
        moment,
      }),
    );
    onClose();
  };

  return (
    <section
      aria-label="New event"
      className="space-y-3 rounded-xl border border-sky-800 bg-gray-950/60 p-3"
    >
      <p className="text-xs font-bold text-gray-100">
        {`New event at P${periodNumber} ${formatVideoTime(playback.currentSec)}`}
      </p>
      {sides.length > 1 && (
        <StudioToggleGroup
          label="Team of the new event"
          options={sides.map((item) => ({
            value: item,
            label: teams[item].name,
          }))}
          value={side}
          onChange={setSide}
        />
      )}
      <div className="grid grid-cols-2 items-end gap-3">
        <StudioSelect
          label="New Event Definition"
          value={definitionId}
          options={[
            { value: "", label: "Choose an event…" },
            ...eventDefinitions.map((item) => ({
              value: item.id,
              label: getEventLabel(item, eventDefinitions),
            })),
          ]}
          onChange={setDefinitionId}
        />
        <span className="flex items-center gap-2 py-1.5 text-xs text-gray-200">
          <input
            id={leadId}
            type="checkbox"
            checked={isLeadToGoal}
            disabled={isGoal}
            onChange={({ target }) => setIsLeadChosen(target.checked)}
          />
          <label htmlFor={leadId}>New event led to a goal</label>
        </span>
      </div>
      {isTeamEvent ? (
        <p className="text-xs text-gray-400">
          {shownPlayer
            ? `An event of the whole team, stored for #${shownPlayer.capNumber} ${shownPlayer.lastName}.`
            : "Nobody of the team can stand for it at this moment."}
        </p>
      ) : (
        <fieldset>
          <legend className="mb-1 text-[11px] font-semibold text-gray-400">
            Player in the water
          </legend>
          {activePlayers.length === 0 && (
            <p className="text-xs text-gray-400">
              Nobody is in the water at this moment. Go to another one, or
              correct the substitutions in Step 3.
            </p>
          )}
          <div className="grid grid-cols-3 gap-1">
            {activePlayers.map((item) => (
              <CapPill
                key={item.lineupId}
                player={item}
                capColor={capColor}
                hint="chooses this player"
                isSelected={item.lineupId === lineupId}
                onClick={() => setLineupId(item.lineupId)}
              />
            ))}
          </div>
        </fieldset>
      )}
      <div className="flex gap-2">
        <StudioButton
          variant="primary"
          disabled={!definition || !shownPlayer}
          onClick={add}
        >
          Add Event at Video Time
        </StudioButton>
        <StudioButton onClick={onClose}>Cancel</StudioButton>
      </div>
    </section>
  );
};

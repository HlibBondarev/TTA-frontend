import React, { useId, useState } from "react";
import { useStudioConfirm } from "../hooks/studioConfirmContext";
import type { FinalReview } from "../hooks/useFinalReview";
import type {
  StudioDraftEvent,
  StudioEventDefinition,
} from "../types/studioEngineTypes";
import {
  findTopCandidate,
  getEventPlayers,
  getQuickPicks,
  isPickNeeded,
  type EventPlayer,
} from "../utils/attributionUtils";
import {
  getEventLabel,
  isScoringDefinition,
  type EventLabeler,
} from "../utils/eventDefinitionRules";
import {
  assignDefinition,
  assignLeadToGoal,
  assignMoment,
  assignPlayer,
  canMoveEvent,
  CONFIRM_CHANGE,
  CONFIRM_LABEL,
  getPlayerLabel,
} from "../utils/reviewEditUtils";
import { describeEvent, isProtocolEvent } from "../utils/reviewTimelineUtils";
import { formatStage } from "../utils/studioFormatUtils";
import { formatVideoTime } from "../utils/videoTimeUtils";
import { CapPill } from "./CapPill";
import { EventBadges } from "./EventBadges";
import { StudioButton, StudioSelect } from "./StudioControls";

const PICK_HINT = "names this player";
const TOP_CANDIDATE_KEY = "1";

const describeCandidate = ({ candidate }: EventPlayer): string =>
  candidate
    ? `${formatStage(candidate.reason.toLowerCase())} (${candidate.score.toFixed(2)})`
    : PICK_HINT;

interface PlayerGroupProps {
  title: string;
  players: readonly EventPlayer[];
  event: StudioDraftEvent;
  /** Candidate who can also be accepted with a key. */
  topCandidate: EventPlayer | undefined;
  onPick: (player: EventPlayer) => void;
}

const PlayerGroup: React.FC<PlayerGroupProps> = ({
  title,
  players,
  event,
  topCandidate,
  onPick,
}) =>
  players.length === 0 ? null : (
    <fieldset>
      <legend className="mb-1 text-[11px] font-semibold text-gray-400">
        {title}
      </legend>
      <div className="grid grid-cols-3 gap-1">
        {players.map((player) => (
          <CapPill
            key={player.lineupId}
            player={player}
            capColor={event.capColor}
            hint={describeCandidate(player)}
            isSelected={player.lineupId === event.matchLineupId}
            isBenchShown
            shortcut={
              player.lineupId === topCandidate?.lineupId
                ? TOP_CANDIDATE_KEY
                : undefined
            }
            onClick={() => onPick(player)}
          />
        ))}
      </div>
    </fieldset>
  );

interface AttributionProps {
  event: StudioDraftEvent;
  players: readonly EventPlayer[];
  onPick: (player: EventPlayer) => void;
}

/** Names the player with one click; mount it anew (`key`) for another event. */
const Attribution: React.FC<AttributionProps> = ({ event, players, onPick }) => {
  const [isLineupShown, setIsLineupShown] = useState(false);
  const picks = isPickNeeded(event) ? getQuickPicks(players, event) : [];
  const group = {
    event,
    topCandidate: findTopCandidate(players, event),
    onPick,
  };
  return (
    <div className="space-y-2">
      {isLineupShown ? (
        <PlayerGroup {...group} title="Full lineup" players={players} />
      ) : (
        <>
          <PlayerGroup
            {...group}
            title="Candidates of the analysis"
            players={picks.filter(({ candidate }) => candidate !== null)}
          />
          <PlayerGroup
            {...group}
            title="In the water"
            players={picks.filter(({ candidate }) => candidate === null)}
          />
        </>
      )}
      <StudioButton
        aria-pressed={isLineupShown}
        onClick={() => setIsLineupShown(!isLineupShown)}
      >
        {isLineupShown ? "Show players in the water" : "Show full lineup"}
      </StudioButton>
    </div>
  );
};

export type EditSelectedEvent = (
  label: string,
  changes: Partial<StudioDraftEvent>,
  mergeKey?: string,
) => void;

export interface EventInspectorProps {
  event: StudioDraftEvent;
  review: FinalReview;
  onEdit: EditSelectedEvent;
  onDelete: (label: string, eventIds: readonly string[]) => void;
}

const DefinitionFields: React.FC<
  Pick<EventInspectorProps, "event" | "onEdit"> & {
    definitions: readonly StudioEventDefinition[];
  }
> = ({ event, definitions, onEdit }) => {
  const leadId = useId();
  const findDefinition = (definitionId: string) =>
    definitions.find(({ id }) => id === definitionId);
  const isGoal = isScoringDefinition(findDefinition(event.eventDefinitionId));
  const change = (definitionId: string) => {
    const definition = findDefinition(definitionId);
    if (definition) {
      onEdit(
        `Change to ${getEventLabel(definition, definitions)}`,
        assignDefinition(definition),
      );
    }
  };
  return (
    <div className="grid grid-cols-2 items-end gap-3">
      <StudioSelect
        label="Event Definition"
        value={event.eventDefinitionId}
        options={definitions.map((definition) => ({
          value: definition.id,
          label: getEventLabel(definition, definitions),
        }))}
        onChange={change}
      />
      <span className="flex items-center gap-2 py-1.5 text-xs text-gray-200">
        <input
          id={leadId}
          type="checkbox"
          checked={event.isLeadToGoal}
          // A mark that is wrong on a goal can still be removed.
          disabled={isGoal && !event.isLeadToGoal}
          onChange={({ target }) =>
            onEdit("Lead to goal", assignLeadToGoal(target.checked))
          }
        />
        <label htmlFor={leadId}>Led to a goal</label>
      </span>
    </div>
  );
};

/** Deletes the event, or together with the other team's event of the same action. */
const DeleteButtons: React.FC<
  Pick<EventInspectorProps, "event" | "onDelete"> & {
    partner: StudioDraftEvent | undefined;
    labelEvent: EventLabeler;
  }
> = ({ event, partner, labelEvent, onDelete }) => {
  const confirm = useStudioConfirm();
  const name = describeEvent(event, labelEvent);
  const requestDelete = (label: string, events: StudioDraftEvent[]) => {
    const remove = () =>
      onDelete(
        label,
        events.map(({ id }) => id),
      );
    if (!events.some((item) => isProtocolEvent(item))) {
      remove();
      return;
    }
    confirm({
      title: "Delete Protocol Event",
      message: `The paper protocol names this action: ${events.map((item) => describeEvent(item, labelEvent)).join(" and ")}. It will be missing in TTA.`,
      confirmLabel: "Delete",
      onConfirm: remove,
    });
  };
  return (
    <>
      <StudioButton
        variant="danger"
        onClick={() => requestDelete(`Delete ${name}`, [event])}
      >
        Delete
      </StudioButton>
      {partner && (
        <StudioButton
          variant="danger"
          onClick={() =>
            requestDelete(`Delete pair of ${name}`, [event, partner])
          }
        >
          Delete pair
        </StudioButton>
      )}
    </>
  );
};

/** Everything that can be corrected in the selected event. */
export const EventInspector: React.FC<EventInspectorProps> = ({
  event,
  review,
  onEdit,
  onDelete,
}) => {
  const { selection, timeline, playback, periodNumber, readMoment } = review;
  const { labelEvent } = review;
  const { teams, eventDefinitions } = timeline.source.project.studioSnapshot;
  const { videoTimeSec } = event;
  const partner = selection.events.find(
    ({ id }) => id === event.mirroredEventId,
  );
  const isMovable = canMoveEvent(event, { periodNumber });

  const moveToVideoTime = () => {
    const moment = readMoment();
    if (canMoveEvent(event, moment)) {
      onEdit("Time", assignMoment(event, moment));
    }
  };

  return (
    <section
      aria-label="Selected event"
      className="space-y-3 rounded-xl border border-amber-700 bg-gray-950/60 p-3"
    >
      <div className="flex flex-wrap items-center gap-2 text-xs text-gray-100">
        <strong className="text-sm">{describeEvent(event, labelEvent)}</strong>
        <span>{`${teams[event.teamSide].name} · P${event.periodNumber}`}</span>
        {videoTimeSec !== null && (
          <StudioButton
            className="font-mono"
            title="Show exactly this moment"
            onClick={() => playback.seek(videoTimeSec)}
          >
            {formatVideoTime(videoTimeSec)}
          </StudioButton>
        )}
        <EventBadges event={event} />
      </div>
      {event.reviewReasons.length > 0 && (
        <p className="text-[11px] text-gray-400">
          {event.reviewReasons
            .map((reason) => formatStage(reason.toLowerCase()))
            .join(" · ")}
        </p>
      )}
      {partner && (
        <StudioButton
          title="Go to the event of the other team"
          onClick={() => selection.select(partner.id)}
        >
          {`⇄ ${describeEvent(partner, labelEvent)} · ${teams[partner.teamSide].name}`}
        </StudioButton>
      )}
      <Attribution
        key={event.id}
        event={event}
        players={getEventPlayers(timeline.source, event)}
        onPick={(player) =>
          onEdit(getPlayerLabel(player), assignPlayer(player))
        }
      />
      <DefinitionFields
        event={event}
        definitions={eventDefinitions}
        onEdit={onEdit}
      />
      <div className="flex flex-wrap gap-2">
        <StudioButton
          variant="primary"
          disabled={!event.needsReview}
          shortcut="C"
          onClick={() => onEdit(CONFIRM_LABEL, CONFIRM_CHANGE)}
        >
          {CONFIRM_LABEL}
        </StudioButton>
        <StudioButton
          disabled={!isMovable}
          title={
            isMovable
              ? undefined
              : `The protocol places this event in P${event.periodNumber}.`
          }
          onClick={moveToVideoTime}
        >
          Use Video Time
        </StudioButton>
        <DeleteButtons
          event={event}
          partner={partner}
          labelEvent={labelEvent}
          onDelete={onDelete}
        />
      </div>
    </section>
  );
};

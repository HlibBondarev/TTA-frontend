import React, { memo, useCallback, useEffect, useRef } from "react";
import type { EventSelection } from "../hooks/useFinalReview";
import type {
  StudioDraftEvent,
  StudioSnapshot,
  TeamSide,
} from "../types/studioEngineTypes";
import type { EventLabeler } from "../utils/eventDefinitionRules";
import { SIDE_LABELS } from "../utils/lineupUtils";
import { REVIEW_REASONS } from "../utils/reviewEditUtils";
import type { ReviewStatusFilter } from "../utils/reviewTimelineUtils";
import { formatVideoTime } from "../utils/videoTimeUtils";
import { CapNumber } from "./CapPill";
import { EventBadges } from "./EventBadges";
import { StudioButton, StudioToggleGroup } from "./StudioControls";

const ALL = "all";
const STATUS_OPTIONS: readonly { value: ReviewStatusFilter; label: string }[] = [
  { value: ALL, label: "All" },
  { value: "needs_review", label: "Needs Review" },
  { value: "unresolved", label: "Unresolved" },
];

interface FilterBarProps {
  selection: EventSelection;
  sides: readonly TeamSide[];
  periodNumbers: readonly number[];
}

const FilterBar: React.FC<FilterBarProps> = ({
  selection,
  sides,
  periodNumbers,
}) => {
  const { filter, setFilter, openCount, selectNeighbor } = selection;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <StudioToggleGroup
          label="Status of the events"
          options={STATUS_OPTIONS}
          value={filter.status}
          onChange={(status) => setFilter({ status })}
        />
        {sides.length > 1 && (
          <StudioToggleGroup<TeamSide | typeof ALL>
            label="Team of the events"
            options={[
              { value: ALL, label: "Both Teams" },
              ...sides.map((side) => ({
                value: side,
                label: SIDE_LABELS[side],
              })),
            ]}
            value={filter.teamSide ?? ALL}
            onChange={(side) =>
              setFilter({ teamSide: side === ALL ? null : side })
            }
          />
        )}
        <StudioToggleGroup
          label="Period of the events"
          options={[
            { value: ALL, label: "All Periods" },
            ...periodNumbers.map((period) => ({
              value: String(period),
              label: `P${period}`,
            })),
          ]}
          value={String(filter.periodNumber ?? ALL)}
          onChange={(period) =>
            setFilter({ periodNumber: period === ALL ? null : Number(period) })
          }
        />
      </div>
      <div className="flex items-center gap-2">
        <StudioButton
          disabled={openCount === 0}
          shortcut="["
          onClick={() => selectNeighbor("previous")}
        >
          ← Prev Review
        </StudioButton>
        <StudioButton
          disabled={openCount === 0}
          shortcut="]"
          onClick={() => selectNeighbor("next")}
        >
          Next Review →
        </StudioButton>
        <span className="text-[11px] text-gray-400">
          {`${openCount} to review`}
        </span>
      </div>
    </div>
  );
};

const getRowClass = (
  { reviewReasons }: StudioDraftEvent,
  isSelected: boolean,
): string => {
  if (isSelected) return "border-amber-400 bg-amber-950/70";
  return reviewReasons.includes(REVIEW_REASONS.rosterHint)
    ? "border-amber-700 bg-amber-950/30 hover:border-amber-500"
    : "border-gray-800 bg-gray-950/60 hover:border-gray-600";
};

interface EventRowProps {
  event: StudioDraftEvent;
  teamName: string;
  isSelected: boolean;
  labelEvent: EventLabeler;
  onSelect: (eventId: string) => void;
}

const EventRowView: React.FC<EventRowProps> = ({
  event,
  teamName,
  isSelected,
  labelEvent,
  onSelect,
}) => {
  const rowRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (isSelected) rowRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [isSelected]);
  const { periodNumber, videoTimeSec, resolvedCapNumber, capColor } = event;
  return (
    <li>
      <button
        ref={rowRef}
        type="button"
        aria-pressed={isSelected}
        onClick={() => onSelect(event.id)}
        className={`flex w-full cursor-pointer flex-wrap items-center gap-2 rounded-lg border px-2 py-1 text-left text-xs text-gray-100 ${getRowClass(event, isSelected)}`}
      >
        <span className="w-20 shrink-0 font-mono">
          {`P${periodNumber} ${videoTimeSec === null ? "–:––" : formatVideoTime(videoTimeSec)}`}
        </span>{" "}
        {resolvedCapNumber === null ? (
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-red-700 font-black text-red-300">
            ?
          </span>
        ) : (
          <CapNumber capColor={capColor} capNumber={resolvedCapNumber} />
        )}{" "}
        <span className="font-bold">{labelEvent(event)}</span>{" "}
        <span className="text-gray-400">{teamName}</span>{" "}
        <EventBadges event={event} />
      </button>
    </li>
  );
};

const EventRow = memo(EventRowView);

interface EventListProps
  extends Pick<EventRowProps, "labelEvent" | "onSelect"> {
  rows: readonly StudioDraftEvent[];
  selectedId: string | undefined;
  teams: StudioSnapshot["teams"];
}

const EventListView: React.FC<EventListProps> = ({
  rows,
  selectedId,
  teams,
  labelEvent,
  onSelect,
}) => (
  // Low enough to leave room for the selected event beside the video.
  <ol aria-label="Events" className="max-h-64 space-y-1 overflow-y-auto pr-1">
    {rows.map((event) => (
      <EventRow
        key={event.id}
        event={event}
        teamName={teams[event.teamSide].name}
        isSelected={event.id === selectedId}
        labelEvent={labelEvent}
        onSelect={onSelect}
      />
    ))}
  </ol>
);

/** A match has hundreds of events, which must not be drawn again with every move of the video. */
const EventList = memo(EventListView);

/** Calls the latest version of a function, but is itself always the same. */
const useStableSelect = (
  select: EventSelection["select"],
): EventSelection["select"] => {
  const latestRef = useRef(select);
  useEffect(() => {
    latestRef.current = select;
  }, [select]);
  return useCallback((eventId) => latestRef.current(eventId), []);
};

export interface EventsTabProps
  extends FilterBarProps,
    Pick<EventListProps, "teams" | "labelEvent"> {}

/** Events of both teams in match order. */
export const EventsTab: React.FC<EventsTabProps> = ({
  teams,
  labelEvent,
  ...filterBar
}) => {
  const { rows, events, selected, select } = filterBar.selection;
  const onSelect = useStableSelect(select);
  return (
    <div className="space-y-3">
      <FilterBar {...filterBar} />
      <p className="text-[11px] text-gray-400">
        {`${rows.length} of ${events.length} events`}
      </p>
      {rows.length === 0 ? (
        <p className="text-xs text-gray-400">No events match the filters.</p>
      ) : (
        <EventList
          rows={rows}
          selectedId={selected?.id}
          teams={teams}
          labelEvent={labelEvent}
          onSelect={onSelect}
        />
      )}
    </div>
  );
};

import React, { useState } from "react";
import type { FinalReview } from "../hooks/useFinalReview";
import type { ReviewEditor } from "../hooks/useReviewEdits";
import type {
  ProtocolUnplacedRosterHint,
  StudioDraftEvent,
} from "../types/studioEngineTypes";
import { SIDE_LABELS } from "../utils/lineupUtils";
import { formatColor } from "../utils/protocolSheet";
import { addEvent, deleteEvents } from "../utils/reviewEditUtils";
import { describeEvent } from "../utils/reviewTimelineUtils";
import { AnchorsTab } from "./AnchorsTab";
import { EventCreator } from "./EventCreator";
import { EventInspector, type EditSelectedEvent } from "./EventInspector";
import { EventsTab } from "./EventsTab";
import { StudioButton, StudioPanel, StudioToggleGroup } from "./StudioControls";
import { SubstitutionsTab } from "./SubstitutionsTab";

export type ReviewTab = "events" | "anchors" | "substitutions";

const TAB_OPTIONS: readonly { value: ReviewTab; label: string }[] = [
  { value: "events", label: "Events" },
  { value: "anchors", label: "Time Anchors" },
  { value: "substitutions", label: "Substitutions" },
];

const describeHint = ({
  teamSide,
  capColor,
  capNumber,
  kind,
  count,
  reason,
}: ProtocolUnplacedRosterHint): string =>
  `${SIDE_LABELS[teamSide]} ${formatColor(capColor)} #${capNumber}: ${count} × ${kind}. ${reason}`;

/** Fouls whose place in the match only the reviewer can find. */
const UnplacedHintsBanner: React.FC<{
  hints: readonly ProtocolUnplacedRosterHint[];
}> = ({ hints }) =>
  hints.length === 0 ? null : (
    <section
      aria-label="Fouls without a place in the match"
      className="space-y-1 rounded-xl border border-amber-700 bg-amber-950/50 p-3 text-xs text-amber-100"
    >
      <p className="font-bold">
        The protocol marks these fouls only on the roster. Events that may be
        one of them are highlighted.
      </p>
      <ul className="list-disc space-y-0.5 pl-4">
        {hints.map((hint) => (
          <li key={`${hint.teamSide}-${hint.capNumber}-${hint.kind}`}>
            {describeHint(hint)}
          </li>
        ))}
      </ul>
    </section>
  );

interface EventsAreaProps {
  review: FinalReview;
  editor: ReviewEditor;
  onEditEvent: EditSelectedEvent;
}

/** Periods of the video, and those that only the protocol knows. */
const getPeriodNumbers = ({ timeline, selection }: FinalReview): number[] =>
  [
    ...new Set(
      [...timeline.periods, ...selection.events].map(
        ({ periodNumber }) => periodNumber,
      ),
    ),
  ].toSorted((a, b) => a - b);

const EventsArea: React.FC<EventsAreaProps> = ({
  review,
  editor,
  onEditEvent,
}) => {
  const [isCreating, setIsCreating] = useState(false);
  const { selection, timeline, draft, labelEvent } = review;
  const { sides, source } = timeline;
  const { selected } = selection;

  const add = (event: StudioDraftEvent) => {
    editor.edit(`Add ${describeEvent(event, labelEvent)}`, (content) =>
      addEvent(content, event),
    );
    // The video already shows the moment of the new event.
    selection.mark(event);
  };

  return (
    <div className="space-y-3">
      <UnplacedHintsBanner
        hints={draft.unplacedRosterHints.filter(({ teamSide }) =>
          sides.includes(teamSide),
        )}
      />
      <EventsTab
        selection={selection}
        sides={sides}
        periodNumbers={getPeriodNumbers(review)}
        teams={source.project.studioSnapshot.teams}
        labelEvent={labelEvent}
      />
      {isCreating ? (
        <EventCreator
          review={review}
          onAdd={add}
          onClose={() => setIsCreating(false)}
        />
      ) : (
        <StudioButton onClick={() => setIsCreating(true)}>
          + Add Event
        </StudioButton>
      )}
      {selected && (
        <EventInspector
          event={selected}
          review={review}
          onEdit={onEditEvent}
          onDelete={(label, eventIds) =>
            editor.edit(label, (content) => deleteEvents(content, eventIds))
          }
        />
      )}
    </div>
  );
};

export interface ReviewPanelProps extends EventsAreaProps {
  tab: ReviewTab;
  onTabChange: (tab: ReviewTab) => void;
  onOpenSubstitutions: () => void;
}

/** Everything that is going to be published, beside the video that proves it. */
export const ReviewPanel: React.FC<ReviewPanelProps> = ({
  tab,
  onTabChange,
  onOpenSubstitutions,
  ...props
}) => {
  const { review, editor } = props;
  return (
    <StudioPanel title="Match Timeline">
      <StudioToggleGroup
        label="Part of the review"
        options={TAB_OPTIONS}
        value={tab}
        onChange={onTabChange}
      />
      {tab === "events" && <EventsArea {...props} />}
      {tab === "anchors" && (
        <AnchorsTab review={review} onEdit={editor.edit} />
      )}
      {tab === "substitutions" && (
        <SubstitutionsTab
          timeline={review.timeline}
          onSeek={review.playback.seek}
          onEdit={onOpenSubstitutions}
        />
      )}
    </StudioPanel>
  );
};

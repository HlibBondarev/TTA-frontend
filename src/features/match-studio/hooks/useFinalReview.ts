import { useMemo, useState } from "react";
import type { StudioEngineClient } from "../services/studioEngineClient";
import type {
  StudioAnalysisDraft,
  StudioDraftEvent,
  StudioProject,
} from "../types/studioEngineTypes";
import {
  createEventLabeler,
  type EventLabeler,
} from "../utils/eventDefinitionRules";
import { findActorSighting, type ActorSighting } from "../utils/frameGeometry";
import { getDefaultMatchFields } from "../utils/publishRequestUtils";
import type { MatchFields, ReviewMoment } from "../utils/reviewEditUtils";
import {
  compareEvents,
  filterEvents,
  findReviewNeighbor,
  NO_FILTER,
  type EventFilter,
} from "../utils/reviewTimelineUtils";
import { findPeriodAt, toVideoTimestamp } from "../utils/videoTimeUtils";
import { useMatchTimeline, type MatchTimeline } from "./useMatchTimeline";
import type { NeighborDirection } from "./usePlayerShortcuts";
import type { ReviewEditor } from "./useReviewEdits";
import { useReviewVideo, type UseReviewVideoResult } from "./useReviewVideo";
import { useStudioPlayback, type StudioPlayback } from "./useStudioPlayback";
import { useVisualEvidence, type VisualEvidence } from "./useVisualEvidence";

/** An event is shown from a little before, so that the action can be seen coming. */
const EVENT_LEAD_SEC = 2;
const FIRST_PERIOD = 1;

interface EventList {
  /** Events of the published teams in match order. */
  events: StudioDraftEvent[];
  filter: EventFilter;
  setFilter: (changes: Partial<EventFilter>) => void;
  /** Events that match the filter. */
  rows: StudioDraftEvent[];
  /** Events of the chosen team and period that need a review. */
  openCount: number;
  selected: StudioDraftEvent | null;
  /** Selects an event without moving the video. */
  mark: (event: StudioDraftEvent) => void;
  clear: () => void;
}

/** List of the events with its filter and the selected event. */
export interface EventSelection extends EventList {
  /** Selects an event and shows it in the video. */
  select: (eventId: string) => void;
  selectNeighbor: (direction: NeighborDirection) => void;
}

export interface FinalReview {
  /** Draft with the changes of the reviewer. */
  draft: StudioAnalysisDraft;
  matchFields: MatchFields;
  defaultMatchFields: MatchFields;
  timeline: MatchTimeline;
  playback: StudioPlayback;
  video: UseReviewVideoResult;
  selection: EventSelection;
  /** Names an event so that it cannot be mistaken for the one of the other team. */
  labelEvent: EventLabeler;
  /** Where the analysis has seen the player of the selected event. */
  sighting: ActorSighting | null;
  evidence: VisualEvidence;
  /** Period that the video shows. */
  periodNumber: number;
  /** Reads the exact moment that the video shows. */
  readMoment: () => ReviewMoment;
}

/** Filters the events and keeps one of them selected, also while it is edited. */
function useEventList(events: StudioDraftEvent[]): EventList & {
  findNeighbor: (direction: NeighborDirection) => StudioDraftEvent | undefined;
} {
  const [filter, setFilter] = useState(NO_FILTER);
  // A deleted event stays the place from which the next one is searched.
  const [cursor, setCursor] = useState<StudioDraftEvent | null>(null);
  // The list is long, so it keeps its identity as long as nothing changes in it.
  const rows = useMemo(() => filterEvents(events, filter), [events, filter]);
  const scope = filterEvents(events, { ...filter, status: "all" });
  const selected = events.find(({ id }) => id === cursor?.id) ?? null;
  // That place is the last one of the event, not the one at which it was selected.
  if (selected !== null && selected !== cursor) setCursor(selected);

  return {
    events,
    filter,
    setFilter: (changes) => setFilter({ ...filter, ...changes }),
    rows,
    openCount: scope.filter(({ needsReview }) => needsReview).length,
    selected,
    mark: setCursor,
    clear: () => setCursor(null),
    findNeighbor: (direction) =>
      findReviewNeighbor(scope, selected ?? cursor, direction),
  };
}

/**
 * Derives the final review from the project, the draft and the changes of the reviewer.
 *
 * @param baseDraft - Draft as the engine has made it.
 */
export function useFinalReview(
  client: StudioEngineClient,
  project: StudioProject,
  baseDraft: StudioAnalysisDraft,
  { content }: ReviewEditor,
): FinalReview {
  const { events: reviewedEvents, timeAnchors, matchFields } = content;
  const { projectId } = project;
  const { eventDefinitions } = project.studioSnapshot;
  const { videoStartUtc } = baseDraft.videoMetadata;

  const draft = useMemo(
    () => ({ ...baseDraft, events: reviewedEvents, timeAnchors }),
    [baseDraft, reviewedEvents, timeAnchors],
  );
  const defaultMatchFields = useMemo(
    () => getDefaultMatchFields(project, baseDraft),
    [project, baseDraft],
  );
  const shownMatchFields = useMemo(
    () => ({ ...defaultMatchFields, ...matchFields }),
    [defaultMatchFields, matchFields],
  );

  const timeline = useMatchTimeline(project, draft);
  const { sides, periods, deadIntervals } = timeline;
  const events = useMemo(
    () =>
      reviewedEvents
        .filter(({ teamSide }) => sides.includes(teamSide))
        .toSorted(compareEvents),
    [reviewedEvents, sides],
  );
  const playback = useStudioPlayback(deadIntervals);
  const { videoRef, seek, readTimeSec, currentSec } = playback;
  const video = useReviewVideo(client, projectId, videoRef);

  // The list of the events is only drawn again if this function changes.
  const labelEvent = useMemo(
    () => createEventLabeler(eventDefinitions),
    [eventDefinitions],
  );
  const { findNeighbor, ...list } = useEventList(events);
  const { selected } = list;
  const sighting = findActorSighting(baseDraft.events, selected?.id);
  const evidence = useVisualEvidence({
    client,
    projectId,
    access: video.access,
    playback,
    event: selected,
    sighting,
  });

  const select = (event: StudioDraftEvent | undefined) => {
    if (!event) return;
    const { videoTimeSec } = event;
    list.mark(event);
    // An image of the previous event must not decide about this one.
    evidence.loupe.clear();
    videoRef.current?.pause();
    if (videoTimeSec !== null) seek(Math.max(0, videoTimeSec - EVENT_LEAD_SEC));
  };

  const getPeriodNumber = (timeSec: number): number =>
    findPeriodAt(periods, timeSec)?.periodNumber ?? FIRST_PERIOD;

  return {
    draft,
    matchFields: shownMatchFields,
    defaultMatchFields,
    timeline,
    playback,
    video,
    selection: {
      ...list,
      select: (eventId) => select(list.events.find(({ id }) => id === eventId)),
      selectNeighbor: (direction) => select(findNeighbor(direction)),
    },
    labelEvent,
    sighting,
    evidence,
    periodNumber: getPeriodNumber(currentSec),
    readMoment: () => {
      const videoTimeSec = readTimeSec();
      return {
        periodNumber: getPeriodNumber(videoTimeSec),
        videoTimeSec,
        timestamp: toVideoTimestamp(videoStartUtc, videoTimeSec),
      };
    },
  };
}

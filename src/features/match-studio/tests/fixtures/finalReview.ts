import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement, type FC } from "react";
import { vi } from "vitest";
import {
  FinalReviewStep,
  type FinalReviewStepProps,
} from "../../components/FinalReviewStep";
import { StudioConfirmProvider } from "../../components/StudioConfirmProvider";
import { useReviewEdits } from "../../hooks/useReviewEdits";
import { useStudioDraft } from "../../hooks/useStudioDraft";
import type {
  StudioAnalysisDraft,
  StudioDraftEvent,
  StudioProject,
} from "../../types/studioEngineTypes";
import { WATER_POLO_EVENT_IDS as IDS } from "../../utils/eventDefinitionIds";
import { getPresencesFingerprint } from "../../utils/publishRequestUtils";
import { REVIEW_REASONS } from "../../utils/reviewEditUtils";
import {
  createAnalyzedProject,
  createDraft,
  createDraftEvent,
  createGoalPair,
  createStartingPresences,
  VIDEO_START,
} from "./draftFixtures";
import {
  createAnalysisState,
  createEngineClientMock,
  getLineupId,
  type EngineClientMock,
} from "./studioFixtures";

/** Match of two periods whose goal and three other events wait for a review. */

const [goal, conceded] = createGoalPair(null, 100);

export const GOAL: StudioDraftEvent = {
  ...goal,
  needsReview: true,
  candidateLineupIds: [
    {
      matchLineupId: getLineupId("home", 6),
      capNumber: 6,
      score: 0.62,
      reason: "CAP_PARTLY_VISIBLE",
    },
  ],
};
export const CONCEDED = conceded;
/** The analysis has seen its player and kept both kinds of cap crops. */
export const STEAL = createDraftEvent(IDS.steal, "home", 4, 50, {
  source: "visual",
  isLeadToGoal: true,
  leadsToEventId: GOAL.id,
  actorBboxNormalized: [0.4, 0.5, 0.45, 0.6],
  hasCropSheet: true,
  hasRetryCropSheet: true,
});
export const EXCLUSION = createDraftEvent(IDS.exclusion, "guest", 3, 200, {
  needsReview: true,
  reviewReasons: [REVIEW_REASONS.rosterHint],
  normalizedMatchTimeSec: 90,
  isNormalizedTimeLocked: true,
});
export const TIMEOUT = createDraftEvent(IDS.timeout, "home", 1, 300, {
  isTeamEvent: true,
  actionCode: "ТА",
});
export const LATE_STEAL = createDraftEvent(IDS.steal, "guest", 5, 700, {
  source: "visual",
  needsReview: true,
});
/** The recording does not show it. */
export const UNSEEN = createDraftEvent(IDS.exclusion, "home", 5, 800, {
  videoTimeSec: null,
  needsReview: true,
  reviewReasons: [REVIEW_REASONS.outsideCoverage],
  normalizedMatchTimeSec: 240,
  isNormalizedTimeLocked: true,
});

export const REVIEW_EVENTS: readonly StudioDraftEvent[] = [
  STEAL,
  GOAL,
  CONCEDED,
  EXCLUSION,
  TIMEOUT,
  LATE_STEAL,
  UNSEEN,
];

export const createReviewDraft = (
  changes: Partial<StudioAnalysisDraft> = {},
): StudioAnalysisDraft =>
  createDraft({ events: [...REVIEW_EVENTS], ...changes });

type OpenReviewProps = Omit<FinalReviewStepProps, "draftState" | "editor">;

/** Holds the draft and the edits like the open project does. */
const OpenReview: FC<OpenReviewProps> = (props) => {
  const { client, project } = props;
  const draftState = useStudioDraft(client, project);
  const editor = useReviewEdits(
    project.projectId,
    draftState.draft,
    getPresencesFingerprint(project),
  );
  return createElement(FinalReviewStep, { ...props, draftState, editor });
};

export interface ReviewSetup {
  client?: EngineClientMock;
  project?: Partial<StudioProject>;
  draft?: Partial<StudioAnalysisDraft>;
  studio?: Partial<OpenReviewProps["studio"]>;
}

/** Renders the final review with the starters of both teams in the water. */
export const renderFinalReview = async ({
  client = createEngineClientMock(),
  project = {},
  draft = {},
  studio = {},
}: ReviewSetup = {}) => {
  const onOpenStep = vi.fn<OpenReviewProps["onOpenStep"]>();
  const onOpenMyMatches = vi.fn();
  const save = vi.fn().mockResolvedValue(undefined);
  client.getDraft.mockResolvedValue(createReviewDraft(draft));
  const props: OpenReviewProps = {
    client,
    project: createAnalyzedProject({
      presences: [
        ...createStartingPresences("home"),
        ...createStartingPresences("guest"),
      ],
      ...project,
    }),
    studio: { isDirty: false, pendingAction: null, save, ...studio },
    isActive: true,
    onOpenStep,
    onOpenMyMatches,
  };
  const createView = (changes: Partial<OpenReviewProps> = {}) =>
    createElement(
      StudioConfirmProvider,
      null,
      createElement(OpenReview, { ...props, ...changes }),
    );
  const { rerender, unmount } = render(createView());
  // The draft comes first and then the token of its video.
  await act(() => Promise.resolve());
  await act(() => Promise.resolve());
  return {
    client,
    onOpenStep,
    onOpenMyMatches,
    save,
    setActive: (isActive: boolean) => rerender(createView({ isActive })),
    /** The engine completes another analysis, whose draft is not loaded yet. */
    completeAnalysis: () => {
      const analysisState = createAnalysisState({
        ...props.project.analysisState,
        completedAt: "2026-12-06T11:00:00Z",
      });
      rerender(createView({ project: { ...props.project, analysisState } }));
    },
    unmount,
  };
};

const getRowElements = (): HTMLElement[] =>
  within(screen.getByLabelText("Events")).getAllByRole("button");

/** Text of every event in the list, e.g. `P1 0:50.0 4 Steal Lions Lead→Goal`. */
export const getRows = (): string[] =>
  getRowElements().map((row) => row.textContent.replaceAll(/\s+/g, " ").trim());

/** Selects the first event in the list whose text matches. */
export const selectRow = (text: RegExp): void => {
  const index = getRows().findIndex((row) => text.test(row));
  if (index < 0) throw new Error(`No event matches ${text}.`);
  fireEvent.click(getRowElements()[index]);
};

export const getInspector = (): HTMLElement =>
  screen.getByLabelText("Selected event");

/** Cap numbers of a group of players in the inspector. */
export const getPickedCaps = (groupName: string): number[] =>
  within(within(getInspector()).getByRole("group", { name: groupName }))
    .getAllByText(/^Player\d+$/)
    .map(({ textContent }) => Number(textContent.replace(/^\D+/, "")));

/** Time in the middle of the day after the match. */
export const NOW = new Date(Date.parse(VIDEO_START) + 26 * 3_600_000);

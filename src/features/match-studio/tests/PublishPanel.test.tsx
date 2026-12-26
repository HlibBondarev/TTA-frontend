import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../api/client";
import {
  studioBackendService,
  type PublishMatchStudioResponse,
} from "../../../services/studioBackendService";
import { MatchReportModal } from "../../matches/components/MatchReportModal";
import {
  getInspector,
  getRows,
  NOW,
  renderFinalReview,
  selectRow,
} from "./fixtures/finalReview";
import { createMatchSnapshot, VIDEO_START } from "./fixtures/draftFixtures";
import { installMediaElement } from "./fixtures/mediaElement";
import {
  createProtocol,
  createSnapshot,
  getLineupId,
  MATCH_ID,
} from "./fixtures/studioFixtures";
import {
  changeField,
  clickText,
  getPanel,
} from "./fixtures/studioInteractions";

vi.mock("../../../services/studioBackendService", () => ({
  studioBackendService: { publishMatchStudio: vi.fn() },
}));
vi.mock("../../matches/components/MatchReportModal", () => ({
  MatchReportModal: vi.fn(({ onClose }: { onClose: () => void }) => (
    <dialog open aria-label="Match reports">
      <button type="button" onClick={onClose}>
        Close reports
      </button>
    </dialog>
  )),
}));

const PUBLISH = "Publish Match to TTA";
const CONFIRM = "Replace and Publish";
const BLOCKERS = "Solve this before publishing";
const WARNINGS = "Check this before publishing";
const { teams } = createSnapshot();
const publishMatchStudio = vi.mocked(studioBackendService.publishMatchStudio);

const RESPONSE: PublishMatchStudioResponse = {
  matchId: MATCH_ID,
  normalizedTeamIds: [teams.home.id, teams.guest.id],
  syncedEventIds: ["1", "2", "3", "4", "5", "6", "7"],
  syncedAnchorIds: ["1", "2"],
  syncedPresenceIds: ["1"],
  homeScore: 2,
  guestScore: 1,
};

const getPublishButton = () => screen.getByText(PUBLISH, { selector: "button" });
const getDialog = () => screen.getByRole("dialog", { name: PUBLISH });
const getIssues = (title: string) =>
  within(screen.getByLabelText(title))
    .getAllByRole("listitem")
    .map(({ textContent }) => textContent);

/** Names the player of the only event without one, so nothing blocks the match. */
const renderReadyReview = async (
  setup?: Parameters<typeof renderFinalReview>[0],
) => {
  const view = await renderFinalReview(setup);
  selectRow(/ Goal Lions/);
  clickText("Player6", getInspector());
  return view;
};

const confirmPublish = () =>
  act(async () => clickText(CONFIRM, getDialog()));

/** What was sent last, with every part that has to be there. */
const getRequest = () => {
  const { events, anchors, presences, ...request } =
    publishMatchStudio.mock.lastCall?.[1] ?? {};
  if (!events || !anchors || !presences) throw new Error("Nothing was sent.");
  return { ...request, events, anchors, presences };
};

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  installMediaElement();
  publishMatchStudio.mockReset().mockResolvedValue(RESPONSE);
  vi.mocked(MatchReportModal).mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("match result", () => {
  it("starts with the final score of the protocol", async () => {
    await renderFinalReview({ project: { protocol: createProtocol() } });

    expect(screen.getByLabelText("Home Score (Lions)")).toHaveValue("2");
    expect(screen.getByLabelText("Guest Score (Sharks)")).toHaveValue("1");
    expect(screen.getByLabelText("Temperature (°C)")).toHaveValue("");
    expect(screen.getByLabelText("Normalize clean time")).toBeChecked();
  });

  it("explains what is wrong as soon as it is typed", async () => {
    await renderReadyReview();
    expect(getPublishButton()).toBeEnabled();

    changeField("Home Score (Lions)", "3");
    changeField("Temperature (°C)", "hot");

    expect(getIssues(BLOCKERS)).toEqual([
      "Enter the scores of both teams or of neither.",
      "Enter a temperature from -50 to 60 °C.",
    ]);
    expect(getPublishButton()).toBeDisabled();
    clickText("Undo Last Change");
    clickText("Undo Last Change");
    expect(screen.queryByLabelText(BLOCKERS)).not.toBeInTheDocument();
  });
});

describe("issues before publishing", () => {
  it("lead to the first event without a player, whatever the list shows", async () => {
    await renderFinalReview();
    expect(getPublishButton()).toBeDisabled();
    expect(getIssues(BLOCKERS)[0]).toMatch(/^1 event without a player\./);
    clickText("Guest", screen.getByRole("group", { name: "Team of the events" }));
    clickText("Time Anchors");

    clickText("Go to First Event", screen.getByLabelText(BLOCKERS));
    expect(getRows()).toHaveLength(7);
    expect(getInspector()).toHaveTextContent(/^Goal/);
    clickText("Player6", getInspector());

    expect(screen.queryByLabelText(BLOCKERS)).not.toBeInTheDocument();
    expect(getPublishButton()).toBeEnabled();
  });

  it("offer to save the project but do not insist on it", async () => {
    const { save } = await renderReadyReview({ studio: { isDirty: true } });
    expect(getPublishButton()).toBeEnabled();

    clickText("Save Project", screen.getByLabelText(WARNINGS));

    expect(save).toHaveBeenCalledTimes(1);
  });

  it("disappear when their time has come", async () => {
    // The first half of the match is over, by the clock of this computer.
    vi.useFakeTimers({
      toFake: ["Date", "setInterval", "clearInterval"],
      now: Date.parse(VIDEO_START) + 10 * 60_000,
    });
    await renderReadyReview();
    expect(getIssues(BLOCKERS)).toEqual([
      "Some events, anchors or players in the water lie in the future. Check the date of the match and analyze it again.",
    ]);

    act(() => {
      vi.advanceTimersByTime(10 * 60_000);
    });

    expect(screen.queryByLabelText(BLOCKERS)).not.toBeInTheDocument();
  });

  it("wait for a request that changes the project", async () => {
    await renderReadyReview({ studio: { pendingAction: "reattribute" } });

    expect(getIssues(BLOCKERS)).toEqual([
      "The project is being processed. Wait until that has finished.",
    ]);
  });
});

describe("publishing a match", () => {
  it("asks first and says what will be replaced", async () => {
    await renderReadyReview();
    getPublishButton().focus();

    clickText(PUBLISH, getPanel("Match Result & Publish"));

    const dialog = getDialog();
    expect(dialog).toHaveTextContent(
      "All events, time anchors and stays in the water that TTA has stored for Lions and Sharks in this match will be replaced at once.",
    );
    const values = within(dialog)
      .getAllByRole("definition")
      .map(({ textContent }) => textContent);
    expect(values).toEqual([
      "7",
      "20 (10 for each team)",
      "14",
      "as stored in TTA",
      "as stored in TTA",
      "as stored in TTA",
      "computed from the time anchors",
    ]);
    expect(within(dialog).getByLabelText("Warnings")).toHaveTextContent(
      "3 events that nobody has reviewed yet.",
    );
    expect(getPublishButton().closest("[inert]")).not.toBeNull();
    expect(dialog.closest("[inert]")).toBeNull();
    clickText("Cancel", dialog);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(getPublishButton()).toHaveFocus();
    expect(publishMatchStudio).not.toHaveBeenCalled();
  });

  it("sends the reviewed match of both teams and shows what was stored", async () => {
    await renderReadyReview();
    changeField("Home Score (Lions)", "2");
    changeField("Guest Score (Sharks)", "1");
    changeField("Review Video URL", " https://example.com/video ");
    fireEvent.click(screen.getByLabelText("Normalize clean time"));
    expect(screen.getByText("Unpublished edits")).toBeInTheDocument();

    clickText(PUBLISH);
    await confirmPublish();

    expect(publishMatchStudio).toHaveBeenCalledExactlyOnceWith(
      MATCH_ID,
      expect.anything(),
    );
    const request = getRequest();
    expect(request).toMatchObject({
      teamIds: [teams.home.id, teams.guest.id],
      homeScore: 2,
      guestScore: 1,
      temperature: null,
      reviewVideoUrl: "https://example.com/video",
      normalizeTime: false,
    });
    expect(request.events).toHaveLength(7);
    expect(request.events).toContainEqual(
      expect.objectContaining({
        matchLineupId: getLineupId("home", 6),
        eventTimestamp: "2026-12-05T10:01:40Z",
      }),
    );
    expect(request.presences).toHaveLength(14);
    expect(new Set(request.anchors.map(({ id }) => id)).size).toBe(20);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "Published for Lions and Sharks · 7 events · 2 time anchors · 1 stays in the water · clean time of 2 of 2 team(s) normalized · final score 2:1",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("No unpublished edits")).toBeInTheDocument();
    expect(getRows()[1]).toBe("P1 1:40.0 6 Goal Lions");
  });

  it("can be repeated after another change", async () => {
    await renderReadyReview();
    clickText(PUBLISH);
    await confirmPublish();
    const firstIds = new Set(getRequest().anchors.map(({ id }) => id));

    selectRow(/Steal Sharks/);
    clickText("Delete", getInspector());
    expect(screen.getByText("Unpublished edits")).toBeInTheDocument();
    clickText(PUBLISH);
    await confirmPublish();

    const { events, anchors } = getRequest();
    expect(events).toHaveLength(6);
    expect(anchors.some(({ id }) => firstIds.has(id))).toBe(false);
  });

  it("sends the match only once, however often somebody clicks", async () => {
    let answer: (response: PublishMatchStudioResponse) => void = () => {};
    publishMatchStudio.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await renderReadyReview();
    clickText(PUBLISH);
    const button = within(getDialog()).getByText(CONFIRM);

    act(() => {
      button.click();
      button.click();
    });
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent("Publishing…");
    // The answer decides whether the match was published, so the dialog stays.
    fireEvent.keyDown(document.body, { key: "Escape" });
    clickText("✕", getDialog());
    expect(getDialog()).toBeInTheDocument();
    await act(async () => answer(RESPONSE));

    expect(publishMatchStudio).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("explains a refusal, keeps all edits and tries again", async () => {
    publishMatchStudio.mockRejectedValueOnce(
      new ApiError("One or more validation errors occurred.", 400, {
        errors: {
          "Events[0].PeriodNumber": ["Period must exist."],
          "Events[1].PeriodNumber": ["Period must exist."],
          ...Object.fromEntries(
            ["A", "B", "C", "D", "E"].map((name) => [name, [`${name} is wrong.`]]),
          ),
        },
      }),
    );
    await renderReadyReview();
    clickText(PUBLISH);

    await confirmPublish();
    expect(within(getDialog()).getByRole("alert")).toHaveTextContent(
      "One or more validation errors occurred. Period must exist. A is wrong. B is wrong. C is wrong. D is wrong. And 1 more.",
    );
    expect(screen.getByText("Unpublished edits")).toBeInTheDocument();
    const [, firstRequest] = publishMatchStudio.mock.calls[0];
    await confirmPublish();

    expect(publishMatchStudio.mock.calls[1][1]).toEqual(firstRequest);
    expect(screen.getByText(/^Published for/)).toBeInTheDocument();
  });

  it("shows why the database has refused the match", async () => {
    publishMatchStudio.mockRejectedValue(
      new ApiError("An event belongs to another match.", 409),
    );
    await renderReadyReview();
    clickText(PUBLISH);

    await confirmPublish();

    expect(within(getDialog()).getByRole("alert")).toHaveTextContent(
      /^An event belongs to another match\.$/,
    );
  });

  it("says that nothing is lost when the answer does not arrive", async () => {
    publishMatchStudio.mockRejectedValue(new Error("Request timed out."));
    await renderReadyReview();
    clickText(PUBLISH);

    await confirmPublish();

    expect(within(getDialog()).getByRole("alert")).toHaveTextContent(
      /^Request timed out\. TTA may have stored the match all the same\. Publishing it again is safe/,
    );
  });
});

describe("after publishing", () => {
  const publish = async (setup?: Parameters<typeof renderFinalReview>[0]) => {
    const view = await renderReadyReview(setup);
    clickText(PUBLISH);
    await confirmPublish();
    return view;
  };

  it("opens the reports of both teams in front of the review", async () => {
    const { sportConfiguration } = createSnapshot();
    await publish({
      project: {
        studioSnapshot: createMatchSnapshot({
          sportConfiguration: { ...sportConfiguration, shotMap: "Goal map" },
        }),
      },
    });
    const button = screen.getByText("View Match Reports");

    fireEvent.click(button);
    expect(vi.mocked(MatchReportModal).mock.lastCall?.[0]).toMatchObject({
      isOpen: true,
      matchId: MATCH_ID,
      teamId: teams.home.id,
      teamName: "Lions",
      guestTeamId: teams.guest.id,
      guestTeamName: "Sharks",
      playground: "Pool",
      shotMap: "Goal map",
    });
    expect(button.closest("[inert]")).not.toBeNull();
    clickText("Close reports");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(button.closest("[inert]")).toBeNull();
  });

  it("only opens the report of the team that was published", async () => {
    const mode = { mode: "single_team", singleTeamSide: "guest" } as const;
    await renderFinalReview({ project: mode, draft: mode });
    clickText(PUBLISH);
    await confirmPublish();
    expect(getRequest().teamIds).toEqual([teams.guest.id]);

    clickText("View Match Reports");

    expect(vi.mocked(MatchReportModal).mock.lastCall?.[0]).toMatchObject({
      teamId: teams.guest.id,
      guestTeamId: undefined,
    });
  });

  it("leads to the tracked matches", async () => {
    const { onOpenMyMatches } = await publish();

    clickText("Go to My Tracked Matches");

    expect(onOpenMyMatches).toHaveBeenCalledTimes(1);
  });

  it("shows an answer without details", async () => {
    publishMatchStudio.mockResolvedValue({ matchId: MATCH_ID });

    await publish();

    expect(
      screen.getByText(
        "Published for Lions and Sharks · 0 events · 0 time anchors · 0 stays in the water · clean time of 0 of 2 team(s) normalized",
      ),
    ).toBeInTheDocument();
  });
});

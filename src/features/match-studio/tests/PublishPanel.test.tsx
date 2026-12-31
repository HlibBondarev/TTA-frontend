import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../api/client";
import {
  studioBackendService,
  type PublishMatchStudioResponse,
} from "../../../services/studioBackendService";
import { MatchReportModal } from "../../matches/components/MatchReportModal";
import {
  createReviewDraft,
  EXCLUSION,
  getInspector,
  getRows,
  NOW,
  renderFinalReview,
  selectRow,
  TIMEOUT,
} from "./fixtures/finalReview";
import {
  createMatchSnapshot,
  createStartingPresences,
  VIDEO_START,
} from "./fixtures/draftFixtures";
import { installMediaElement } from "./fixtures/mediaElement";
import {
  createProtocol,
  createSnapshot,
  createStitchedState,
  getLineupId,
  MATCH_ID,
  PROJECT_ID,
} from "./fixtures/studioFixtures";
import {
  changeField,
  clickText,
  getPanel,
} from "./fixtures/studioInteractions";
import { saveStudioConnection } from "../utils/studioConnectionStorage";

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

const UNPUBLISHED = "Unpublished edits";
const NO_UNPUBLISHED = "No unpublished edits";
const REPORTS = "View Match Reports";
const REVIEW_ITEM = `tta-match-studio-review:${PROJECT_ID}`;

const RESPONSE: PublishMatchStudioResponse = {
  matchId: MATCH_ID,
  publishedTeamIds: [teams.home.id, teams.guest.id],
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

const publishMatch = () => {
  clickText(PUBLISH);
  return confirmPublish();
};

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

describe("video of the local engine", () => {
  const LOCAL_VIDEO = "Use Local Engine Video";
  const API_KEY = "saved-api-key";
  const VIDEO_URL = `http://localhost:8123/v1/studio/projects/${PROJECT_ID}/review-video`;

  beforeEach(() => {
    saveStudioConnection({
      baseUrl: "http://localhost:8123",
      apiKey: API_KEY,
      isKeyRemembered: true,
    });
  });

  it("is published with one click, without a token or a key in its address", async () => {
    await renderReadyReview();

    clickText(LOCAL_VIDEO);

    const input = screen.getByLabelText<HTMLInputElement>("Review Video URL");
    expect(input).toHaveValue(VIDEO_URL);
    expect(input.value).not.toMatch(/[?#]|token/);
    expect(input.value).not.toContain(API_KEY);
    await publishMatch();
    expect(getRequest().reviewVideoUrl).toBe(VIDEO_URL);
  });

  it("replaces another address in one edit", async () => {
    await renderReadyReview();
    changeField("Review Video URL", "https://example.com/video");

    clickText(LOCAL_VIDEO);

    expect(screen.getByLabelText("Review Video URL")).toHaveValue(VIDEO_URL);
  });

  it.each(["queued", "processing", "failed", "cancelled"] as const)(
    "is not offered while a new stitching of an older video is %s",
    async (status) => {
      await renderFinalReview({
        project: { stitchState: createStitchedState({ status }) },
      });

      expect(screen.getByText(LOCAL_VIDEO)).toBeDisabled();
    },
  );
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

  it("wait for the draft of a new analysis, while the previous one is shown", async () => {
    const { client, completeAnalysis } = await renderReadyReview();
    expect(getPublishButton()).toBeEnabled();
    let sendDraft = () => {};
    client.getDraft.mockImplementation(
      () =>
        new Promise((resolve) => {
          sendDraft = () =>
            resolve(createReviewDraft({ draftId: "draft-2", events: [TIMEOUT] }));
        }),
    );

    completeAnalysis();
    expect(getRows()).toHaveLength(7);
    expect(getIssues(BLOCKERS)).toEqual([
      "A new draft is being loaded. Wait until it is shown.",
    ]);
    expect(getPublishButton()).toBeDisabled();
    await act(async () => sendDraft());

    expect(getRows()).toHaveLength(1);
    expect(screen.queryByLabelText(BLOCKERS)).not.toBeInTheDocument();
    expect(getPublishButton()).toBeEnabled();
  });

  it("stay until the draft of a new analysis could be loaded", async () => {
    const { client, completeAnalysis } = await renderReadyReview();
    client.getDraft.mockRejectedValueOnce(new Error("The engine is busy."));

    await act(async () => completeAnalysis());
    expect(getRows()).toHaveLength(7);
    expect(getIssues(BLOCKERS)).toEqual([
      "The latest draft could not be loaded, so the events may be outdated: The engine is busy. Retry that at the top of this step.",
    ]);
    expect(getPublishButton()).toBeDisabled();
    await act(async () => clickText("Retry"));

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
    expect(screen.getByText(UNPUBLISHED)).toBeInTheDocument();

    await publishMatch();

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
        "Published for Lions and Sharks · 7 events · 2 time anchors · 1 stays in the water · clean time normalized for Lions and Sharks · final score 2:1",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(NO_UNPUBLISHED)).toBeInTheDocument();
    expect(getRows()[1]).toBe("P1 1:40.0 6 Goal Lions");
  });

  it("can be repeated after another change", async () => {
    await renderReadyReview();
    await publishMatch();
    const firstIds = new Set(getRequest().anchors.map(({ id }) => id));

    selectRow(/Steal Sharks/);
    clickText("Delete", getInspector());
    expect(screen.getByText(UNPUBLISHED)).toBeInTheDocument();
    await publishMatch();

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
    expect(screen.getByText(UNPUBLISHED)).toBeInTheDocument();
    const [, firstRequest] = publishMatchStudio.mock.calls[0];
    await confirmPublish();

    expect(publishMatchStudio.mock.calls[1][1]).toEqual(firstRequest);
    expect(screen.getByText(/^Published for/)).toBeInTheDocument();
  });

  it.each([400, 403, 404, 409, 422])(
    "only shows why TTA has refused the match (%d)",
    async (status) => {
      publishMatchStudio.mockRejectedValue(
        new ApiError("An event belongs to another match.", status),
      );
      await renderReadyReview();

      await publishMatch();

      expect(within(getDialog()).getByRole("alert")).toHaveTextContent(
        /^An event belongs to another match\.$/,
      );
    },
  );

  it.each([
    ["no answer", new Error("It failed.")],
    ["a request timeout", new ApiError("It failed.", 408)],
    ["a server error", new ApiError("It failed.", 500)],
    ["a bad gateway", new ApiError("It failed.", 502)],
    ["a gateway timeout", new ApiError("It failed.", 504)],
  ])("says that the result is unknown after %s", async (_name, err) => {
    publishMatchStudio.mockRejectedValue(err);
    await renderReadyReview();

    await publishMatch();

    expect(within(getDialog()).getByRole("alert")).toHaveTextContent(
      /^It failed\. TTA may have stored the match all the same\. Publishing it again is safe/,
    );
  });

  describe("with an expired sign-in", () => {
    const EXPIRED = new ApiError("API Request failed: 401", 401);
    const getAlert = () => within(getDialog()).getByRole("alert");
    /** Another tab stores other edits; the browser reports that to this one. */
    const changeInAnotherTab = () => {
      const ownRecord: object = JSON.parse(
        localStorage.getItem(REVIEW_ITEM) ?? "{}",
      );
      localStorage.setItem(
        REVIEW_ITEM,
        JSON.stringify({ ...ownRecord, writeToken: "another-tab" }),
      );
      act(() => {
        globalThis.dispatchEvent(
          new StorageEvent("storage", { key: REVIEW_ITEM }),
        );
      });
    };
    /** The notice must neither calm the reviewer nor promise a way that may not work. */
    const expectUnsavedNotice = () => {
      expect(getAlert()).toHaveTextContent(
        /Nothing was published, and this browser does not hold the final review edits of this tab\. Do not reload or close this tab while you still need them: reloading to sign in again discards these unsaved edits\./,
      );
      expect(getAlert()).not.toHaveTextContent(
        /saved in this browser|Reload this page|come back here|once more/,
      );
    };

    it("tells how to sign in again, and that the edits are safe", async () => {
      publishMatchStudio.mockRejectedValueOnce(EXPIRED);
      await renderReadyReview();

      await publishMatch();

      expect(getAlert()).toHaveTextContent(
        /^Your TTA sign-in has expired \(401\)\./,
      );
      expect(getAlert()).toHaveTextContent(
        /edits are safely saved in this browser \(localStorage\)\. Reload this page to sign in again, or open TTA in a new tab, sign in and open this project there\. Then choose "Replace and Publish" once more\.$/,
      );
      // Neither the raw message nor the doubt about the result helps here.
      expect(getDialog()).not.toHaveTextContent("API Request failed");
      expect(getDialog()).not.toHaveTextContent("may have stored the match");
      expect(screen.getByText(UNPUBLISHED)).toBeInTheDocument();

      await confirmPublish();

      expect(publishMatchStudio).toHaveBeenCalledTimes(2);
      expect(screen.getByText(/^Published for/)).toBeInTheDocument();
    });

    it("warns against a reload if the edits are not stored", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("Full", "QuotaExceededError");
      });
      publishMatchStudio.mockRejectedValue(EXPIRED);
      await renderReadyReview();

      await publishMatch();

      expectUnsavedNotice();
    });

    it("notices that another tab has replaced the edits while it was open", async () => {
      publishMatchStudio.mockRejectedValue(EXPIRED);
      await renderReadyReview();
      clickText(PUBLISH);

      changeInAnotherTab();
      await confirmPublish();

      expectUnsavedNotice();
    });

    it("corrects its notice when another tab replaces the edits later", async () => {
      publishMatchStudio.mockRejectedValue(EXPIRED);
      await renderReadyReview();
      await publishMatch();
      expect(getAlert()).toHaveTextContent("safely saved");

      changeInAnotherTab();

      expectUnsavedNotice();
      // The dialog still publishes what it was opened with.
      await confirmPublish();
      const [[, firstRequest], [, secondRequest]] =
        publishMatchStudio.mock.calls;
      expect(secondRequest).toBe(firstRequest);
    });

    it("gives way to the reason of the next failure", async () => {
      publishMatchStudio.mockRejectedValueOnce(EXPIRED);
      await renderReadyReview();
      await publishMatch();
      publishMatchStudio.mockRejectedValueOnce(
        new ApiError("Only the owner can do that.", 403),
      );

      await confirmPublish();

      expect(getAlert()).toHaveTextContent(/^Only the owner can do that\.$/);
    });
  });

  it("keeps what another tab has stored while TTA was answering", async () => {
    let foreignItem = "";
    publishMatchStudio.mockImplementation(() => {
      const ownRecord: object = JSON.parse(
        localStorage.getItem(REVIEW_ITEM) ?? "{}",
      );
      foreignItem = JSON.stringify({
        ...ownRecord,
        writeToken: "another-tab",
        matchFields: { temperature: "30" },
      });
      localStorage.setItem(REVIEW_ITEM, foreignItem);
      return Promise.resolve(RESPONSE);
    });
    await renderReadyReview();

    await publishMatch();

    expect(localStorage.getItem(REVIEW_ITEM)).toBe(foreignItem);
    expect(screen.getByText(/^Published for/)).toBeInTheDocument();
    expect(
      screen.getByText(/^Another tab updated this review\./),
    ).toBeInTheDocument();
  });
});

describe("edits after publishing", () => {
  it("are still published after a reset", async () => {
    await renderReadyReview();
    await publishMatch();
    expect(screen.getByText(NO_UNPUBLISHED)).toBeInTheDocument();

    clickText("Reset Review Edits");
    clickText("Reset Edits", screen.getByRole("dialog"));

    expect(screen.getByText(UNPUBLISHED)).toBeInTheDocument();
  });

  it("are remembered when a field gets its first value again", async () => {
    // Nothing else is edited, so the review equals the draft in the end.
    const setup = { draft: { events: [EXCLUSION, TIMEOUT] } };
    const { unmount } = await renderFinalReview(setup);
    changeField("Temperature (°C)", "25");
    await publishMatch();
    expect(screen.getByText(NO_UNPUBLISHED)).toBeInTheDocument();
    changeField("Temperature (°C)", "");
    expect(screen.getByText(UNPUBLISHED)).toBeInTheDocument();
    unmount();

    await renderFinalReview(setup);

    expect(screen.getByText(UNPUBLISHED)).toBeInTheDocument();
    expect(screen.queryByText(/earlier visit/)).not.toBeInTheDocument();
  });

  it("include substitutions that were published without saving them", async () => {
    const { unmount } = await renderReadyReview({ studio: { isDirty: true } });
    await publishMatch();
    expect(screen.getByText(NO_UNPUBLISHED)).toBeInTheDocument();
    unmount();

    // The engine only knows the substitutions of the last time the project was saved.
    await renderFinalReview({
      project: { presences: createStartingPresences("home") },
    });

    expect(getRows()[1]).toBe("P1 1:40.0 6 Goal Lions");
    expect(screen.getByText(UNPUBLISHED)).toBeInTheDocument();
  });
});

describe("after publishing", () => {
  const publish = async (setup?: Parameters<typeof renderFinalReview>[0]) => {
    const view = await renderReadyReview(setup);
    await publishMatch();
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
    const button = screen.getByText(REPORTS);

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

  it.each([
    ["the published video", "https://a.example.com/v", "https://a.example.com/v"],
    ["the video that TTA already had", null, "https://b.example.com/v"],
    ["the same for an older TTA", undefined, "https://b.example.com/v"],
  ])("opens the reports with %s", async (_name, published, expected) => {
    const { match } = createSnapshot();
    publishMatchStudio.mockResolvedValue({
      ...RESPONSE,
      reviewVideoUrl: published,
    });
    await publish({
      project: {
        studioSnapshot: createMatchSnapshot({
          match: { ...match, reviewVideoUrl: "https://b.example.com/v" },
        }),
      },
    });

    clickText(REPORTS);

    expect(vi.mocked(MatchReportModal).mock.lastCall?.[0].reviewVideoUrl).toBe(
      expected,
    );
  });

  it("tells the reports that there is no video", async () => {
    await publish();

    clickText(REPORTS);

    // Without a value the reports would look for one in the browser's database.
    expect(
      vi.mocked(MatchReportModal).mock.lastCall?.[0].reviewVideoUrl,
    ).toBeNull();
  });

  it("only opens the report of the team that was published", async () => {
    const mode = { mode: "single_team", singleTeamSide: "guest" } as const;
    publishMatchStudio.mockResolvedValue({
      ...RESPONSE,
      publishedTeamIds: [teams.guest.id],
      normalizedTeamIds: [],
    });
    await renderFinalReview({ project: mode, draft: mode });
    await publishMatch();
    expect(getRequest().teamIds).toEqual([teams.guest.id]);
    expect(
      screen.getByText(/^Published for Sharks · .* · clean time not normalized/),
    ).toBeInTheDocument();

    clickText(REPORTS);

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

  it("names the team whose clean time was not computed", async () => {
    publishMatchStudio.mockResolvedValue({
      ...RESPONSE,
      normalizedTeamIds: [teams.guest.id],
    });

    await publish();

    expect(
      screen.getByText(
        / · clean time normalized for Sharks, but not for Lions · /,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(NO_UNPUBLISHED)).toBeInTheDocument();
  });

  it("only counts and opens what TTA has confirmed", async () => {
    publishMatchStudio.mockResolvedValue({
      ...RESPONSE,
      publishedTeamIds: [teams.guest.id],
    });

    await publish();

    const result = screen.getByText(
      /^Published for Sharks, but TTA has not confirmed Lions · 7 events · .* · clean time normalized for Sharks · /,
    );
    expect(result).toHaveTextContent(
      "TTA may not have the data of every team. Publish the match again.",
    );
    expect(result.closest("output")).toHaveClass("text-amber-100");
    expect(screen.getByText(UNPUBLISHED)).toBeInTheDocument();
    clickText(REPORTS);
    expect(vi.mocked(MatchReportModal).mock.lastCall?.[0]).toMatchObject({
      teamId: teams.guest.id,
      teamName: "Sharks",
      guestTeamId: undefined,
    });
  });

  it("does not claim that an answer without teams has published them", async () => {
    publishMatchStudio.mockResolvedValueOnce({ matchId: MATCH_ID });

    await publish();

    expect(
      screen.getByText(
        /^TTA has not confirmed Lions and Sharks · 0 events · 0 time anchors · 0 stays in the water/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(UNPUBLISHED)).toBeInTheDocument();
    expect(screen.queryByText(REPORTS)).not.toBeInTheDocument();
    await publishMatch();

    expect(
      screen.getByText(/^Published for Lions and Sharks · /),
    ).toBeInTheDocument();
    expect(screen.getByText(NO_UNPUBLISHED)).toBeInTheDocument();
    expect(screen.getByText(REPORTS)).toBeInTheDocument();
  });
});

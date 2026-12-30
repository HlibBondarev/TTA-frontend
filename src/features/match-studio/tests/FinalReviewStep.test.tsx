import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StudioEngineError } from "../services/studioEngineError";
import {
  createDraftEvent,
  createMatchSnapshot,
  createPresence,
} from "./fixtures/draftFixtures";
import {
  CONCEDED,
  GOAL,
  getInspector,
  getPickedCaps,
  getRows,
  LATE_STEAL,
  NOW,
  renderFinalReview,
  REVIEW_EVENTS,
  selectRow,
  STEAL,
} from "./fixtures/finalReview";
import {
  getVideo,
  installMediaElement,
  scrubTo,
  startPlaying,
} from "./fixtures/mediaElement";
import {
  createEngineClientMock,
  createNativeCrop,
  createSnapshot,
  getLineupId,
  getTestCropSheetUrl,
  getTestVideoUrl,
  PROJECT_ID,
} from "./fixtures/studioFixtures";
import {
  changeField,
  clickText,
  getPanel,
} from "./fixtures/studioInteractions";
import { WATER_POLO_EVENT_IDS as IDS } from "./fixtures/waterPoloCatalog";

const STEAL_ROW = "P1 0:50.0 4 Steal Lions Lead→Goal";
const GOAL_ROW = "P1 1:40.0 ? Goal Lions Needs ReviewNo Player";
const CONCEDED_ROW = "P1 1:40.0 1 Goal Conceded Sharks";
const EXCLUSION_ROW =
  "P1 3:20.0 3 Exclusion Sharks Needs ReviewProtocolRoster Foul";
const TIMEOUT_ROW = "P1 5:00.0 1 Timeout Lions ProtocolTeam";
const LATE_STEAL_ROW = "P2 11:40.0 5 Steal Sharks Needs Review";
const UNSEEN_ROW =
  "P2 –:–– 5 Exclusion Lions Needs ReviewProtocolOutside Video";
const ALL_ROWS = [
  STEAL_ROW,
  GOAL_ROW,
  CONCEDED_ROW,
  EXCLUSION_ROW,
  TIMEOUT_ROW,
  LATE_STEAL_ROW,
  UNSEEN_ROW,
];

const LEAD = "Led to a goal";
const USE_VIDEO_TIME = "Use Video Time";
const UNDO = "Undo Last Change";
const LOUPE_AREA = "Loupe area on the video";
const REVIEW_ITEM = `tta-match-studio-review:${PROJECT_ID}`;
const TAB_CONFLICT =
  "Another tab updated this review. Reload the page before making further changes to avoid overwriting its edits.";

const pressKey = (init: KeyboardEventInit, target: Element = document.body) =>
  fireEvent.keyDown(target, init);

const clickIn = (text: string | RegExp) => clickText(text, getInspector());

/** Player of the inspector, e.g. to name one of them. */
const clickPlayer = (capNumber: number) => clickIn(`Player${capNumber}`);

/** Does something and waits for the answer of the engine. */
const settle = (action: () => void) => act(async () => action());

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  installMediaElement();
  let urlCount = 0;
  const createObjectURL = vi.fn(() => {
    urlCount += 1;
    return `blob:crop-${urlCount}`;
  });
  vi.stubGlobal(
    "URL",
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("final review: event list", () => {
  it("shows the events of both teams in match order with everything to notice", async () => {
    await renderFinalReview();

    expect(getRows()).toEqual(ALL_ROWS);
    expect(screen.getByText("7 of 7 events")).toBeInTheDocument();
    expect(screen.getByText("4 to review")).toBeInTheDocument();
  });

  it("filters by status, team and period", async () => {
    await renderFinalReview();

    clickText("Needs Review", screen.getByRole("group", { name: "Status of the events" }));
    expect(getRows()).toEqual([
      GOAL_ROW,
      EXCLUSION_ROW,
      LATE_STEAL_ROW,
      UNSEEN_ROW,
    ]);
    clickText("Guest", screen.getByRole("group", { name: "Team of the events" }));
    expect(getRows()).toEqual([EXCLUSION_ROW, LATE_STEAL_ROW]);
    expect(screen.getByText("2 to review")).toBeInTheDocument();
    clickText("P2", screen.getByRole("group", { name: "Period of the events" }));
    expect(getRows()).toEqual([LATE_STEAL_ROW]);
    clickText("Unresolved");
    expect(screen.getByText("No events match the filters.")).toBeInTheDocument();
    clickText("Both Teams");
    clickText("All Periods");

    expect(getRows()).toEqual([GOAL_ROW]);
  });

  it("only knows the team of a single-team project", async () => {
    const mode = { mode: "single_team", singleTeamSide: "guest" } as const;
    await renderFinalReview({ project: mode, draft: mode });

    expect(getRows()).toEqual([CONCEDED_ROW, EXCLUSION_ROW, LATE_STEAL_ROW]);
    expect(
      screen.queryByRole("group", { name: "Team of the events" }),
    ).not.toBeInTheDocument();
  });

  it("shows an event from two seconds before and pauses", async () => {
    await renderFinalReview();
    await startPlaying();

    selectRow(/Conceded/);

    expect(getVideo().currentTime).toBe(98);
    expect(getVideo().paused).toBe(true);
    selectRow(/–:––/);
    expect(getVideo().currentTime).toBe(98);
    expect(within(getInspector()).getByText("Exclusion #5")).toBeInTheDocument();
  });

  it("goes through the reviews with buttons and keys", async () => {
    await renderFinalReview();
    const isSelected = (text: string) =>
      within(getInspector()).getByText(text, { selector: "strong" });

    clickText("Next Review →");
    expect(isSelected("Goal")).toBeInTheDocument();
    pressKey({ key: "]" });
    expect(isSelected("Exclusion #3")).toBeInTheDocument();
    // The same key on a Ukrainian keyboard.
    pressKey({ key: "ї", code: "BracketRight" });
    expect(isSelected("Steal #5")).toBeInTheDocument();
    pressKey({ key: "[" });
    expect(isSelected("Exclusion #3")).toBeInTheDocument();
    clickText("← Prev Review");
    clickText("← Prev Review");

    expect(isSelected("Exclusion #5")).toBeInTheDocument();
  });

  it("stays where it is if nothing is left to review", async () => {
    await renderFinalReview({ draft: { events: [STEAL, CONCEDED] } });
    selectRow(/Steal/);

    pressKey({ key: "]" });

    expect(within(getInspector()).getByText("Steal #4")).toBeInTheDocument();
    expect(screen.getByText("Next Review →")).toBeDisabled();
  });

  it("leaves the keys to text fields", async () => {
    await renderFinalReview();
    const field = screen.getByLabelText("Review Video URL");

    pressKey({ key: "]" }, field);
    pressKey({ key: " " }, field);

    expect(screen.queryByLabelText("Selected event")).not.toBeInTheDocument();
    expect(getVideo().paused).toBe(true);
  });

  it("lists fouls without a place and marks events that may be them", async () => {
    await renderFinalReview({
      draft: {
        unplacedRosterHints: [
          {
            teamSide: "guest",
            capColor: "blue",
            capNumber: 3,
            matchLineupId: getLineupId("guest", 3),
            kind: "exclusion",
            count: 2,
            reason: "The timeline has no row for it.",
          },
        ],
      },
    });

    expect(
      screen.getByLabelText("Fouls without a place in the match"),
    ).toHaveTextContent(
      "Guest Blue #3: 2 × exclusion. The timeline has no row for it.",
    );
  });
});

describe("final review: selected event", () => {
  it("names a candidate of the analysis with one click", async () => {
    await renderFinalReview();
    selectRow(/ Goal Lions/);
    expect(getPickedCaps("Candidates of the analysis")).toEqual([6]);
    expect(getPickedCaps("In the water")).toEqual([1, 2, 3, 4, 5, 7]);
    expect(
      within(getInspector()).getByTitle(/Player6 · .*\(0\.62\)$/),
    ).toHaveAttribute("aria-pressed", "false");

    clickPlayer(6);

    expect(getRows()[1]).toBe("P1 1:40.0 6 Goal Lions");
    expect(
      within(getInspector()).getByTitle(/Player6/),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("3 to review")).toBeInTheDocument();
  });

  it("offers the whole lineup with everybody who was not in play", async () => {
    await renderFinalReview({
      draft: {
        events: [
          ...REVIEW_EVENTS,
          createDraftEvent(IDS.redCard, "home", 7, 20),
          createDraftEvent(IDS.exclusion, "home", 3, 95),
        ],
      },
    });
    selectRow(/ Goal Lions/);
    expect(getPickedCaps("In the water")).toEqual([1, 2, 4, 5]);

    clickIn("Show full lineup");

    expect(getPickedCaps("Full lineup")).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
    const getPill = (capNumber: number) =>
      within(getInspector()).getByTitle(new RegExp(`Player${capNumber} ·`));
    expect(getPill(3)).toHaveTextContent("EX 13s");
    expect(getPill(7)).toHaveTextContent("DQ");
    expect(getPill(8)).toHaveTextContent("BENCH");
    clickPlayer(8);
    expect(getRows()).toContain("P1 1:40.0 8 Goal Lions");
    clickIn("Show players in the water");

    // Whoever is named stays among the players to choose from.
    expect(getPickedCaps("In the water")).toContain(8);
  });

  it("keeps the player who stands for a team unless the lineup is opened", async () => {
    await renderFinalReview();
    selectRow(/Timeout/);
    const inspector = within(getInspector());
    expect(inspector.getByText("Team")).toBeInTheDocument();
    expect(inspector.queryByText(/^Player\d/)).not.toBeInTheDocument();

    clickIn("Show full lineup");
    clickPlayer(2);

    expect(getRows()).toContain("P1 5:00.0 2 Timeout Lions ProtocolTeam");
  });

  it("tells a goal from a conceded goal, which have the same name in TTA", async () => {
    await renderFinalReview();
    selectRow(/ Goal Lions/);

    const options = within(screen.getByLabelText("Event Definition"))
      .getAllByRole("option")
      .map(({ textContent }) => textContent);
    expect(options.filter((name) => /^Goal\b/.test(name))).toEqual([
      "Goal",
      "Goal Conceded",
    ]);
    changeField("Event Definition", IDS.goalConceded);

    expect(getRows()[1]).toBe(
      "P1 1:40.0 ? Goal Conceded Lions Needs ReviewNo Player",
    );
    expect(
      screen.getByText("Change to Goal Conceded · Goal"),
    ).toBeInTheDocument();
  });

  it("changes the action, and a goal is never what led to one", async () => {
    await renderFinalReview();
    selectRow(/Steal Lions/);
    const lead = screen.getByLabelText(LEAD);
    expect(lead).toBeChecked();
    fireEvent.click(lead);
    expect(getRows()[0]).toBe("P1 0:50.0 4 Steal Lions");
    fireEvent.click(lead);

    changeField("Event Definition", IDS.goal);

    expect(getRows()[0]).toBe("P1 0:50.0 4 Goal Lions");
    expect(lead).not.toBeChecked();
    expect(lead).toBeDisabled();
    changeField("Event Definition", IDS.turnover);
    expect(lead).toBeEnabled();
  });

  it("moves an event to the time of the video", async () => {
    await renderFinalReview();
    selectRow(/Steal Sharks/);
    scrubTo(110.5);

    clickIn(USE_VIDEO_TIME);

    expect(getRows()).toContain("P1 1:50.5 5 Steal Sharks Needs Review");
    expect(getRows().indexOf("P1 1:50.5 5 Steal Sharks Needs Review")).toBe(3);
    scrubTo(20);
    clickIn("1:50.5");
    expect(getVideo().currentTime).toBe(110.5);
  });

  it("keeps an event of the protocol in its period", async () => {
    await renderFinalReview();
    selectRow(/–:––/);
    scrubTo(110);
    expect(screen.getByText(USE_VIDEO_TIME)).toBeDisabled();
    expect(screen.getByText(USE_VIDEO_TIME)).toHaveAttribute(
      "title",
      "The protocol places this event in P2.",
    );

    scrubTo(810);
    clickIn(USE_VIDEO_TIME);

    // It is seen now, so nothing is estimated any more.
    expect(getRows()).toContain("P2 13:30.0 5 Exclusion Lions Needs ReviewProtocol");
  });

  it("checks the exact moment of the video before it moves an event", async () => {
    await renderFinalReview();
    selectRow(/–:––/);
    scrubTo(810);
    // The page has not noticed this jump into the first period yet.
    getVideo().currentTime = 110;

    clickIn(USE_VIDEO_TIME);

    expect(getRows()).toEqual(ALL_ROWS);
  });

  it("confirms an event as it is", async () => {
    await renderFinalReview();
    selectRow(/Exclusion Sharks/);

    clickIn("Confirm");

    expect(getRows()).toContain("P1 3:20.0 3 Exclusion Sharks ProtocolRoster Foul");
    expect(within(getInspector()).getByText("Confirm")).toBeDisabled();
  });

  it("clears the selection with Escape", async () => {
    await renderFinalReview();
    selectRow(/Steal Lions/);

    pressKey({ key: "Escape" });

    expect(screen.queryByLabelText("Selected event")).not.toBeInTheDocument();
  });
});

describe("final review: pairs and deletions", () => {
  it("leads to the same action of the other team", async () => {
    await renderFinalReview();
    selectRow(/ Goal Lions/);

    clickIn("⇄ Goal Conceded #1 · Sharks");

    expect(within(getInspector()).getByText("⇄ Goal · Lions")).toBeInTheDocument();
  });

  it("deletes only the selected event, and the other one stands alone", async () => {
    await renderFinalReview();
    selectRow(/ Goal Lions/);

    clickIn("Delete");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(getRows()).toEqual(ALL_ROWS.filter((row) => row !== GOAL_ROW));
    selectRow(/Conceded/);
    expect(within(getInspector()).queryByText(/⇄/)).not.toBeInTheDocument();
    expect(screen.queryByText("Delete pair")).not.toBeInTheDocument();
    clickText(UNDO);
    expect(getRows()).toEqual(ALL_ROWS);
    expect(within(getInspector()).getByText(/⇄/)).toBeInTheDocument();
  });

  it("deletes a pair in one step", async () => {
    await renderFinalReview();
    selectRow(/ Goal Lions/);

    clickIn("Delete pair");
    expect(getRows()).toHaveLength(ALL_ROWS.length - 2);
    // The search goes on where the deleted event was.
    pressKey({ key: "]" });
    expect(within(getInspector()).getByText("Exclusion #3")).toBeInTheDocument();
    clickText(UNDO);

    expect(getRows()).toEqual(ALL_ROWS);
  });

  it("goes on from the place to which a deleted event was moved", async () => {
    await renderFinalReview();
    selectRow(/Steal Lions/);
    scrubTo(150);
    clickIn(USE_VIDEO_TIME);
    expect(getRows()[2]).toMatch(/^P1 2:30\.0 4 Steal Lions/);
    clickIn("Delete");

    pressKey({ key: "]" });

    // The goal at 1:40 waits for a review, too, but it is behind that place.
    expect(getInspector()).toHaveTextContent(/^Exclusion/);
  });

  it("asks before it deletes what the protocol names", async () => {
    await renderFinalReview({
      draft: {
        events: [
          { ...GOAL, source: "visual" },
          { ...CONCEDED, source: "protocol_mirrored" },
        ],
      },
    });
    selectRow(/ Goal Lions/);

    clickIn("Delete pair");
    const dialog = screen.getByRole("dialog", { name: "Delete Protocol Event" });
    expect(dialog).toHaveTextContent("Goal and Goal Conceded #1");
    clickText("Cancel", dialog);
    expect(getRows()).toHaveLength(2);
    clickIn("Delete pair");
    clickText("Delete", screen.getByRole("dialog"));

    expect(screen.getByText("No events match the filters.")).toBeInTheDocument();
  });
});

describe("final review: new events", () => {
  const ADD = "Add Event at Video Time";

  it("are added at the moment of the video and selected", async () => {
    await renderFinalReview();
    scrubTo(120.25);
    clickText("+ Add Event");
    const creator = screen.getByLabelText("New event");
    expect(creator).toHaveTextContent("New event at P1 2:00.3");
    expect(screen.getByText(ADD)).toBeDisabled();

    clickText("Sharks", creator);
    changeField("New Event Definition", IDS.turnover);
    clickText("Player2", creator);
    clickText(ADD);

    expect(screen.queryByLabelText("New event")).not.toBeInTheDocument();
    expect(getRows()[3]).toBe("P1 2:00.3 2 Turnover Sharks");
    expect(within(getInspector()).getByText("Turnover #2")).toBeInTheDocument();
    expect(getVideo().currentTime).toBe(120.25);
  });

  it("can say that they led to a goal, unless they are one", async () => {
    await renderFinalReview();
    clickText("+ Add Event");
    const creator = screen.getByLabelText("New event");
    // The game has not started yet.
    expect(creator).toHaveTextContent("Nobody is in the water at this moment.");
    scrubTo(20);
    expect(creator).not.toHaveTextContent("Nobody is in the water");
    const lead = screen.getByLabelText("New event led to a goal");
    fireEvent.click(lead);
    expect(lead).toBeChecked();
    changeField("New Event Definition", IDS.goal);
    expect(lead).not.toBeChecked();
    expect(lead).toBeDisabled();
    changeField("New Event Definition", IDS.steal);
    clickText("Player2", creator);

    clickText(ADD);

    expect(getRows()[0]).toBe("P1 0:20.0 2 Steal Lions Lead→Goal");
  });

  it("of a whole team are stored for its goalkeeper", async () => {
    await renderFinalReview();
    scrubTo(400);
    clickText("+ Add Event");

    changeField("New Event Definition", IDS.timeout);
    expect(
      screen.getByText("An event of the whole team, stored for #1 Player1."),
    ).toBeInTheDocument();
    clickText(ADD);

    expect(getRows()).toContain("P1 6:40.0 1 Timeout Lions Team");
  });

  it("are not added for a player who has just left the water", async () => {
    await renderFinalReview({
      project: {
        presences: [
          createPresence("home", 2, 10, 580),
          createPresence("home", 4, 10, 100),
        ],
      },
    });
    scrubTo(99.9);
    clickText("+ Add Event");
    const creator = screen.getByLabelText("New event");
    changeField("New Event Definition", IDS.turnover);
    clickText("Player4", creator);
    // The video plays, but the page has not noticed yet that the player has left.
    getVideo().currentTime = 100.1;

    clickText(ADD);
    expect(getRows()).toEqual(ALL_ROWS);
    expect(creator).toBeInTheDocument();
    getVideo().currentTime = 99.8;
    clickText(ADD);

    expect(getRows()).toContain("P1 1:39.8 4 Turnover Lions");
    expect(creator).not.toBeInTheDocument();
  });

  it("of a whole team go to somebody who is in the water at that moment", async () => {
    await renderFinalReview({
      project: {
        presences: [
          createPresence("home", 1, 10, 100),
          createPresence("home", 2, 10, 580),
        ],
      },
    });
    scrubTo(99.9);
    clickText("+ Add Event");
    changeField("New Event Definition", IDS.timeout);
    expect(screen.getByText(/stored for #1 Player1/)).toBeInTheDocument();
    getVideo().currentTime = 100.1;

    clickText(ADD);

    expect(getRows()).toContain("P1 1:40.1 2 Timeout Lions Team");
  });

  it("of a team without players cannot be added", async () => {
    await renderFinalReview({
      project: { studioSnapshot: createMatchSnapshot({ guestLineup: [] }) },
    });
    clickText("+ Add Event");
    clickText("Sharks", screen.getByLabelText("New event"));

    changeField("New Event Definition", IDS.timeout);

    expect(
      screen.getByText("Nobody of the team can stand for it at this moment."),
    ).toBeInTheDocument();
    expect(screen.getByText(ADD)).toBeDisabled();
  });

  it("are not added when the creator is closed", async () => {
    await renderFinalReview();
    clickText("+ Add Event");

    clickText("Cancel");

    expect(getRows()).toEqual(ALL_ROWS);
    expect(screen.getByText("+ Add Event")).toBeInTheDocument();
  });
});

describe("final review: anchors and substitutions", () => {
  const openAnchors = async () => {
    const view = await renderFinalReview();
    clickText("Time Anchors");
    return view;
  };
  const getAnchors = () =>
    within(screen.getByLabelText("Time anchors")).getAllByRole("listitem");
  const getAnchor = (label: string) => screen.getByLabelText(label);

  it("adds an anchor at the moment of the video", async () => {
    await openAnchors();
    const count = getAnchors().length;
    scrubTo(450);

    changeField("New anchor", "StoppageEnd");
    clickText("+ Add Anchor at P1 7:30.0");

    expect(getAnchors()).toHaveLength(count + 1);
    expect(getAnchor("P1 Stoppage End at 7:30.0")).toBeInTheDocument();
    expect(screen.getByText("Add P1 Stoppage End")).toBeInTheDocument();
  });

  it("moves an anchor within its period, and takes that back", async () => {
    await openAnchors();
    scrubTo(12);

    clickText(USE_VIDEO_TIME, getAnchor("P1 Period Start at 0:10.0"));

    expect(getAnchor("P1 Period Start at 0:12.0")).toBeInTheDocument();
    expect(
      within(getAnchor("P2 Period Start at 10:20.0")).getByText(USE_VIDEO_TIME),
    ).toBeDisabled();
    clickText(UNDO);
    expect(getAnchor("P1 Period Start at 0:10.0")).toBeInTheDocument();
  });

  it("checks the exact moment of the video before it moves an anchor", async () => {
    await openAnchors();
    scrubTo(599.9);
    // The video has entered the second period, but the page has not noticed that yet.
    getVideo().currentTime = 600.1;

    clickText(USE_VIDEO_TIME, getAnchor("P1 Period End at 9:40.0"));

    expect(getAnchor("P1 Period End at 9:40.0")).toBeInTheDocument();
    expect(screen.getByText(UNDO)).toBeDisabled();
    getVideo().currentTime = 599.8;
    clickText(USE_VIDEO_TIME, getAnchor("P1 Period End at 9:40.0"));
    expect(getAnchor("P1 Period End at 9:59.8")).toBeInTheDocument();
  });

  it("shows, confirms and deletes an anchor", async () => {
    const anchor = "P1 Stoppage Start at 1:40.0";
    await renderFinalReview({
      draft: {
        timeAnchors: [
          {
            id: "doubtful",
            type: "StoppageStart",
            periodNumber: 1,
            videoTimeSec: 100,
            timestamp: "2026-12-05T10:01:40Z",
            confidence: 0.4,
            needsReview: true,
            evidence: null,
            stoppageReason: "goal",
          },
        ],
      },
    });
    clickText("Time Anchors");
    expect(getAnchor(anchor)).toHaveTextContent("Needs Review");

    clickText("1:40.0", getAnchor(anchor));
    expect(getVideo().currentTime).toBe(100);
    clickText("Confirm", getAnchor(anchor));
    expect(getAnchor(anchor)).not.toHaveTextContent("Needs Review");
    clickText("Delete", getAnchor(anchor));

    expect(
      screen.getByText("The match has no time anchors yet."),
    ).toBeInTheDocument();
  });

  it("sums up who was in the water and leads to the third step", async () => {
    const { onOpenStep } = await renderFinalReview({
      project: {
        presences: [
          createPresence("home", 1, 10, 580),
          createPresence("home", 4, 10, 200),
          createPresence("home", 8, 200, 580),
        ],
      },
    });
    clickText("Substitutions");

    const period = screen.getByLabelText("Substitutions of period 1");
    expect(
      within(period)
        .getAllByRole("listitem")
        .map(({ textContent }) => textContent),
    ).toEqual([
      "0:10.0LionsStarts with #1 #4",
      "0:10.0SharksNo players entered",
      "3:20.0Lions#4 → #8",
    ]);
    clickText("3:20.0", period);
    expect(getVideo().currentTime).toBe(200);
    clickText("Edit in Step 3");

    expect(onOpenStep).toHaveBeenCalledExactlyOnceWith("substitutions");
  });

  it("shows that nobody was in the water when a period began", async () => {
    await renderFinalReview({
      project: { presences: [createPresence("home", 8, 200, 580)] },
    });
    clickText("Substitutions");

    expect(screen.getByLabelText("Substitutions of period 1")).toHaveTextContent(
      "0:10.0LionsStarts with nobody",
    );
  });

  it("returns to the events for the next review", async () => {
    await openAnchors();

    pressKey({ key: "]" });

    expect(within(getInspector()).getByText("Goal", { selector: "strong" })).toBeInTheDocument();
  });
});

describe("final review: Loupe", () => {
  const HINT = "Pause video to use 4K/6.2K Loupe";

  it("zooms on the actor at the time of the analysis", async () => {
    const { client } = await renderFinalReview();
    expect(screen.getByText("Zoom on Actor")).toBeDisabled();
    selectRow(/Steal Lions/);
    expect(getVideo().currentTime).toBe(48);

    await settle(() => clickText("Zoom on Actor"));

    expect(getVideo().currentTime).toBe(50);
    expect(client.fetchNativeCrop).toHaveBeenCalledExactlyOnceWith(
      PROJECT_ID,
      "media-token",
      {
        x: 0.375,
        y: 0.45,
        w: 0.1,
        h: 0.2,
        videoTimeSec: 50,
        maxOutputSize: 2048,
      },
      expect.anything(),
    );
    const image = screen.getByAltText("Original video at 0:50.0");
    expect(image).toHaveAttribute("src", "blob:crop-1");
    expect(
      screen.getByText(
        "0:50.0 · 768×432 native px at 768, 432 · P1 · 12.500 s of the clip",
      ),
    ).toBeInTheDocument();
    expect(image).toHaveClass("size-full", "object-contain");
  });

  it("enlarges the middle of the image, where the actor is", async () => {
    await renderFinalReview();
    selectRow(/Steal Lions/);
    await settle(() => clickText("Zoom on Actor"));
    // jsdom has no layout: the frame shows a quarter of the enlarged image.
    vi.spyOn(Element.prototype, "scrollWidth", "get").mockReturnValue(1600);
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(800);
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(768);
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(384);

    clickText("2x", screen.getByRole("group", { name: "Loupe zoom" }));

    const image = screen.getByAltText("Original video at 0:50.0");
    expect(image).toHaveClass("h-[200%]", "w-[200%]", "object-contain");
    expect(image.parentElement).toHaveProperty("scrollLeft", 400);
    expect(image.parentElement).toHaveProperty("scrollTop", 192);
  });

  it("waits until the video is paused", async () => {
    const { client } = await renderFinalReview();
    selectRow(/Steal Lions/);
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();

    await startPlaying();

    expect(screen.getByText(HINT)).toBeInTheDocument();
    expect(screen.getByText("Zoom on Actor")).toBeDisabled();
    expect(screen.getByText("Select Loupe Area")).toBeDisabled();
    expect(client.fetchNativeCrop).not.toHaveBeenCalled();
  });

  it("enlarges what is selected with the mouse or the keyboard", async () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 960, 540),
    );
    const { client } = await renderFinalReview();
    scrubTo(30);
    clickText("Select Loupe Area");
    const area = screen.getByLabelText(LOUPE_AREA);
    const point = (clientX: number, clientY: number) => ({ clientX, clientY });
    /** Region of the last request, after everything has settled. */
    const readBox = async () => {
      await settle(() => {});
      return client.fetchNativeCrop.mock.lastCall?.[2];
    };

    fireEvent.pointerMove(area, point(10, 10));
    fireEvent.pointerDown(area, point(192, 108));
    fireEvent.pointerMove(area, point(400, 200));
    fireEvent.pointerUp(area, point(576, 216));
    fireEvent.click(area, { detail: 1 });
    expect(await readBox()).toMatchObject({
      x: 0.2,
      y: 0.2,
      w: 0.4,
      h: 0.2,
      videoTimeSec: 30,
    });
    fireEvent.pointerDown(area, point(96, 54));
    fireEvent.pointerUp(area, point(96, 54));
    expect(await readBox()).toMatchObject({ x: 0, y: 0, w: 0.2, h: 0.2 });
    // Neither another button nor an interrupted drag selects anything.
    fireEvent.pointerDown(area, { ...point(0, 0), button: 2 });
    fireEvent.pointerUp(area, point(0, 0));
    fireEvent.pointerDown(area, point(0, 0));
    fireEvent.pointerCancel(area);
    fireEvent.pointerUp(area, point(0, 0));
    await readBox();
    expect(client.fetchNativeCrop).toHaveBeenCalledTimes(2);
    fireEvent.click(area);

    expect(await readBox()).toMatchObject({ x: 0.4, y: 0.4, w: 0.2, h: 0.2 });
    expect(client.fetchNativeCrop).toHaveBeenCalledTimes(3);
  });

  it("stops selecting with Escape before it clears the selection", async () => {
    await renderFinalReview();
    selectRow(/Steal Lions/);
    clickText("Select Loupe Area");

    pressKey({ key: "Escape" });

    expect(screen.queryByLabelText(LOUPE_AREA)).not.toBeInTheDocument();
    expect(getInspector()).toBeInTheDocument();
  });

  it("forgets a drag that Escape has interrupted", async () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 960, 540),
    );
    const { client } = await renderFinalReview();
    const getSelectedBoxes = () =>
      document.querySelectorAll("rect.stroke-amber-400");
    clickText("Select Loupe Area");
    const area = screen.getByLabelText(LOUPE_AREA);
    fireEvent.pointerDown(area, { clientX: 96, clientY: 54 });
    fireEvent.pointerMove(area, { clientX: 480, clientY: 270 });
    expect(getSelectedBoxes()).toHaveLength(1);

    pressKey({ key: "Escape" });
    expect(getSelectedBoxes()).toHaveLength(0);
    clickText("Select Loupe Area");
    expect(getSelectedBoxes()).toHaveLength(0);
    await settle(() => {
      fireEvent.pointerUp(screen.getByLabelText(LOUPE_AREA), {
        clientX: 480,
        clientY: 270,
      });
    });

    expect(client.fetchNativeCrop).not.toHaveBeenCalled();
  });

  it("explains a failure and repeats the request", async () => {
    const client = createEngineClientMock();
    client.fetchNativeCrop.mockRejectedValueOnce(
      new StudioEngineError("Busy.", "unavailable", 503),
    );
    await renderFinalReview({ client });
    selectRow(/Steal Lions/);
    await settle(() => clickText("Zoom on Actor"));
    const evidence = getPanel("Visual Evidence");
    expect(within(evidence).getByRole("alert")).toHaveTextContent(
      "The local engine is busy with other crops.",
    );

    await settle(() => clickText("Try Again", evidence));

    expect(
      screen.getByAltText("Original video at 0:50.0"),
    ).toBeInTheDocument();
  });

  it("shows an image that comes without details", async () => {
    const client = createEngineClientMock();
    client.fetchNativeCrop.mockResolvedValue(
      createNativeCrop({
        nativeCropRect: null,
        periodNumber: null,
        sourceOffsetSec: null,
      }),
    );
    await renderFinalReview({ client });
    selectRow(/Steal Lions/);

    await settle(() => clickText("Zoom on Actor"));

    const caption = screen
      .getByAltText("Original video at 0:50.0")
      .closest("figure")
      ?.querySelector("figcaption");
    expect(caption).toHaveTextContent(/^0:50\.0/);
    expect(caption).not.toHaveTextContent("px");
  });

  it("forgets the image of the previous event", async () => {
    await renderFinalReview();
    selectRow(/Steal Lions/);
    await settle(() => clickText("Zoom on Actor"));

    selectRow(/Conceded/);

    expect(screen.queryByAltText(/^Original video/)).not.toBeInTheDocument();
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:crop-1");
  });
});

describe("final review: cap crops", () => {
  it("are shown with the token of the video", async () => {
    const { client } = await renderFinalReview();
    expect(screen.getByText("Cap Crop Sheet")).toBeDisabled();
    selectRow(/Steal Lions/);

    clickText("Cap Crop Sheet");
    expect(screen.getByAltText("Cap crops")).toHaveAttribute(
      "src",
      getTestCropSheetUrl(STEAL.id, "media-token"),
    );
    clickText("Retry Crop Sheet");

    expect(screen.getByAltText("Cap crops of the second attempt")).toHaveAttribute(
      "src",
      getTestCropSheetUrl(STEAL.id, "media-token", true),
    );
    expect(getVideo()).toHaveAttribute("src", getTestVideoUrl("media-token"));
    expect(client.createMediaToken).toHaveBeenCalledTimes(1);
    selectRow(/Conceded/);
    expect(screen.getByText("Native 4K/6.2K Loupe")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("get one new token before they count as broken", async () => {
    const { client } = await renderFinalReview();
    client.createMediaToken.mockResolvedValue({
      token: "second-token",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    selectRow(/Steal Lions/);
    clickText("Cap Crop Sheet");
    const failImage = () =>
      act(async () => {
        fireEvent.error(screen.getByAltText("Cap crops"));
      });

    await failImage();
    expect(screen.getByAltText("Cap crops")).toHaveAttribute(
      "src",
      getTestCropSheetUrl(STEAL.id, "second-token"),
    );
    await failImage();
    expect(screen.queryByAltText("Cap crops")).not.toBeInTheDocument();
    expect(client.createMediaToken).toHaveBeenCalledTimes(2);
    clickText("Reload Crops");

    expect(screen.getByAltText("Cap crops")).toBeInTheDocument();
  });

  it("can be loaded later if the engine did not answer at first", async () => {
    const client = createEngineClientMock();
    client.createMediaToken.mockRejectedValueOnce(new Error("Cannot reach it."));
    await renderFinalReview({ client });
    selectRow(/Steal Lions/);
    clickText("Cap Crop Sheet");
    expect(screen.getByText(/The cap crops cannot be loaded/)).toBeInTheDocument();

    await settle(() => clickText("Reload Crops"));

    expect(screen.getByAltText("Cap crops")).toBeInTheDocument();
  });
});

describe("final review: keys", () => {
  const CONFIRM_KEY = { key: "c", code: "KeyC" };
  const ACCEPT_KEY = { key: "1", code: "Digit1" };
  const getUndoLabel = () => screen.queryByText(/ · (Goal|Steal|Exclusion)/);

  it("confirm the selected event, also on a Ukrainian keyboard", async () => {
    await renderFinalReview();
    // Nothing is selected yet.
    expect(pressKey(CONFIRM_KEY)).toBe(true);
    selectRow(/Steal Sharks/);

    expect(pressKey({ key: "с", code: "KeyC" })).toBe(false);

    expect(getRows()).toContain("P2 11:40.0 5 Steal Sharks");
    expect(screen.getByText("Confirm · Steal #5")).toBeInTheDocument();
    // There is nothing left to confirm.
    expect(pressKey(CONFIRM_KEY)).toBe(true);
  });

  it("accept the best candidate of the analysis", async () => {
    await renderFinalReview();
    selectRow(/ Goal Lions/);

    expect(pressKey(ACCEPT_KEY)).toBe(false);

    expect(getRows()[1]).toBe("P1 1:40.0 6 Goal Lions");
    expect(screen.getByText("Player #6 · Goal")).toBeInTheDocument();
    // Another press changes nothing, so one step back is enough.
    pressKey(ACCEPT_KEY);
    clickText(UNDO);
    expect(getRows()[1]).toBe(GOAL_ROW);
  });

  it("do not name anybody whom the analysis has not suggested", async () => {
    await renderFinalReview();
    selectRow(/Steal Sharks/);

    pressKey(ACCEPT_KEY);
    pressKey({ ...ACCEPT_KEY, shiftKey: true });
    pressKey({ ...CONFIRM_KEY, repeat: true });

    expect(getRows()).toEqual(ALL_ROWS);
    expect(getUndoLabel()).not.toBeInTheDocument();
  });

  it("only change an event while the list is shown", async () => {
    await renderFinalReview();
    selectRow(/ Goal Lions/);
    clickText("Time Anchors");

    expect(pressKey(CONFIRM_KEY)).toBe(true);
    expect(pressKey(ACCEPT_KEY)).toBe(true);

    expect(getUndoLabel()).not.toBeInTheDocument();
  });

  it("are shown where they work", async () => {
    await renderFinalReview();
    selectRow(/ Goal Lions/);
    const getKey = (element: HTMLElement | null) =>
      element?.getAttribute("aria-keyshortcuts");

    expect(getKey(screen.getByText("← Prev Review"))).toBe("[");
    expect(getKey(screen.getByText("Next Review →"))).toBe("]");
    expect(getKey(within(getInspector()).getByText("Confirm"))).toBe("C");
    const candidate = within(getInspector())
      .getByText("Player6")
      .closest("button");
    expect(getKey(candidate)).toBe("1");
    expect(
      getInspector().querySelectorAll('[aria-keyshortcuts="1"]'),
    ).toHaveLength(1);
    // The caps are only for the eyes, so they do not change the name of a button.
    expect(
      screen.getByRole("button", { name: "Next Review →" }),
    ).toHaveTextContent("Next Review → ]");
    expect(screen.getByText(/keys next to P/).textContent).toContain(
      "[ ] (keys next to P): prev/next review · 1: accept top candidate · C: confirm · Esc: clear",
    );
  });
});

describe("final review: paired events", () => {
  const FIELD_MAP = "Field Location Map";
  const SYNC = "Sync paired event";
  const { sportConfiguration } = createSnapshot();
  const studioSnapshot = createMatchSnapshot({
    sportConfiguration: {
      ...sportConfiguration,
      shotMap: '<svg viewBox="0 0 100 50"><rect width="100" height="50"/></svg>',
    },
  });
  /** Puts the selected event beside the middle of the field, in both directions. */
  const placeOnField = () => {
    for (const key of ["ArrowUp", "ArrowRight", "ArrowRight"]) {
      pressKey({ key }, screen.getByLabelText(FIELD_MAP));
    }
  };
  const PLACE = "X: 55% | Y: 60%";
  const MIRRORED_PLACE = "X: 45% | Y: 40%";
  const getPlace = () => screen.queryByText(/^X:/)?.textContent;
  const openMaps = async (row: RegExp, events = [...REVIEW_EVENTS]) => {
    await renderFinalReview({ draft: { events }, project: { studioSnapshot } });
    clickText("Show Maps");
    selectRow(row);
  };
  const showGoalMap = () =>
    clickText("Goal", screen.getByRole("group", { name: "Map" }));
  const placeShot = () =>
    fireEvent.click(screen.getByLabelText(/shot/i, { selector: "button" }));

  it("are placed together and taken back in one step", async () => {
    await openMaps(/ Goal Lions/);
    expect(screen.getByLabelText(SYNC)).toBeChecked();
    expect(
      screen.getByText(
        "Goal Conceded #1 of the other team will be updated to the mirrored position.",
      ),
    ).toBeInTheDocument();

    placeOnField();
    expect(getPlace()).toBe(PLACE);
    selectRow(/Goal Conceded/);
    expect(getPlace()).toBe(MIRRORED_PLACE);
    clickText(UNDO);

    expect(getPlace()).toBeUndefined();
    selectRow(/ Goal Lions/);
    expect(getPlace()).toBeUndefined();
    expect(screen.getByText(UNDO)).toBeDisabled();
  });

  it("are announced politely when another event or map is chosen", async () => {
    await openMaps(/ Goal Lions/);
    const status = within(getPanel("Spatial Maps")).getByRole("status");
    expect(status).toHaveTextContent(/^Goal Conceded #1 .*mirrored position/);
    expect(status).toHaveAttribute("aria-live", "polite");
    // The checkbox still has it as its description.
    expect(screen.getByLabelText(SYNC)).toHaveAccessibleDescription(
      status.textContent,
    );

    showGoalMap();
    expect(status).toHaveTextContent(/is no shot in this match/);
    selectRow(/Steal Lions/);

    // A live region only announces changes of an element that stays.
    expect(status).toBeInTheDocument();
    expect(status).toHaveTextContent("The other team has no paired event.");
  });

  it("are placed alone if the reviewer wants that", async () => {
    await openMaps(/ Goal Lions/);

    fireEvent.click(screen.getByLabelText(SYNC));
    expect(screen.getByText(/will not be updated/)).toBeInTheDocument();
    placeOnField();

    expect(getPlace()).toBe(PLACE);
    selectRow(/Goal Conceded/);
    expect(getPlace()).toBeUndefined();
    // The choice holds for the next event as well.
    expect(screen.getByLabelText(SYNC)).not.toBeChecked();
  });

  it("share the place on the goal if both are shots", async () => {
    await openMaps(/ Goal Lions/, [GOAL, { ...CONCEDED, isShot: true }]);
    showGoalMap();
    expect(screen.getByText(/same shot location/)).toBeInTheDocument();

    placeShot();
    selectRow(/Goal Conceded/);

    expect(screen.getByText(/50(\.00)?%.*50(\.00)?%/)).toBeInTheDocument();
    clickText("Clear", getPanel("Spatial Maps"));
    selectRow(/ Goal Lions/);
    expect(screen.queryByText(/50(\.00)?%/)).not.toBeInTheDocument();
  });

  it("do not make a shot of an event that is none", async () => {
    await openMaps(/ Goal Lions/);
    showGoalMap();
    expect(screen.getByText(/is no shot in this match/)).toBeInTheDocument();

    placeShot();

    // Only the changed events are stored.
    const item = localStorage.getItem(REVIEW_ITEM);
    expect(item).toContain('"shotLocationX":50');
    expect(item).not.toContain(`"id":"${CONCEDED.id}"`);
  });

  it("are found by their time for a steal and its turnover", async () => {
    const turnover = createDraftEvent(IDS.turnover, "guest", 7, 51.5, {
      source: "visual",
    });
    await openMaps(/Steal Lions/, [STEAL, turnover]);

    placeOnField();
    selectRow(/Turnover/);

    expect(getPlace()).toBe(MIRRORED_PLACE);
  });

  it("stay independent on the field after a blocked shot", async () => {
    const blocked = createDraftEvent(IDS.shotBlocked, "home", 4, 60);
    const block = createDraftEvent(IDS.fieldBlock, "guest", 5, 60);
    await openMaps(/Shot Blocked/, [
      { ...blocked, mirroredEventId: block.id },
      { ...block, mirroredEventId: blocked.id },
    ]);
    expect(
      screen.getByText(/^Field Block #5 of the other team is never synced/),
    ).toBeInTheDocument();

    placeOnField();
    selectRow(/Field Block/);

    expect(getPlace()).toBeUndefined();
  });
});

describe("final review: maps", () => {
  const FIELD_MAP = "Field Location Map";
  const { sportConfiguration } = createSnapshot();
  const shotMap = '<svg viewBox="0 0 100 50"><rect width="100" height="50"/></svg>';

  it("place an event on the field without moving the video", async () => {
    await renderFinalReview();
    clickText("Show Maps");
    expect(screen.getByText("Select an event first.")).toBeInTheDocument();
    selectRow(/Steal Lions/);
    const map = screen.getByLabelText(FIELD_MAP);

    pressKey({ key: "ArrowUp" }, map);
    pressKey({ key: "ArrowRight" }, map);

    expect(screen.getByText("X: 55% | Y: 55%")).toBeInTheDocument();
    expect(getVideo().currentTime).toBe(48);
    expect(screen.getByText("Goal", { selector: "button" })).toBeDisabled();
    // Both steps belong to one change.
    clickText(UNDO);
    expect(screen.queryByText(/^X:/)).not.toBeInTheDocument();
    clickText("Hide Maps");
    expect(screen.queryByLabelText(FIELD_MAP)).not.toBeInTheDocument();
  });

  it("place a shot on the goal", async () => {
    const snapshot = createSnapshot({
      sportConfiguration: { ...sportConfiguration, shotMap },
    });
    await renderFinalReview({ project: { studioSnapshot: snapshot } });
    clickText("Show Maps");
    selectRow(/ Goal Lions/);
    clickText("Goal", screen.getByRole("group", { name: "Map" }));

    fireEvent.click(screen.getByLabelText(/shot/i, { selector: "button" }));

    expect(screen.getByText(/50(\.00)?%.*50(\.00)?%/)).toBeInTheDocument();
    expect(screen.getByText("Shot location · Goal")).toBeInTheDocument();
  });

  it("tell that the tournament has no map of the goal", async () => {
    await renderFinalReview();
    clickText("Show Maps");
    selectRow(/ Goal Lions/);

    clickText("Goal", screen.getByRole("group", { name: "Map" }));

    expect(
      screen.getByText("This tournament has no map of the goal."),
    ).toBeInTheDocument();
  });
});

describe("final review: edits", () => {
  it("are restored after a reload and can be reset", async () => {
    const { unmount } = await renderFinalReview();
    selectRow(/ Goal Lions/);
    clickPlayer(6);
    expect(screen.getByText("Unpublished edits")).toBeInTheDocument();
    unmount();

    await renderFinalReview();
    expect(getRows()[1]).toBe("P1 1:40.0 6 Goal Lions");
    expect(
      screen.getByText("Your edits of an earlier visit are back."),
    ).toBeInTheDocument();
    clickText("Dismiss");
    expect(screen.queryByText(/earlier visit/)).not.toBeInTheDocument();
    clickText("Reset Review Edits");
    clickText("Reset Edits", screen.getByRole("dialog"));

    expect(getRows()).toEqual(ALL_ROWS);
    expect(screen.getByText("No unpublished edits")).toBeInTheDocument();
    expect(screen.getByText("Reset Review Edits")).toBeDisabled();
  });

  it("are discarded when the draft has another revision", async () => {
    const { unmount } = await renderFinalReview();
    selectRow(/ Goal Lions/);
    clickPlayer(6);
    unmount();

    await renderFinalReview({ draft: { revision: 2 } });

    expect(getRows()).toEqual(ALL_ROWS);
    expect(screen.getByText(/so they were discarded/)).toBeInTheDocument();
  });

  it("warn if the browser cannot store them", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Full", "QuotaExceededError");
    });
    await renderFinalReview();
    selectRow(/Steal Sharks/);

    clickIn("Confirm");

    expect(
      screen.getByText(/This browser cannot store your edits/),
    ).toBeInTheDocument();
  });

  it("leave those of another tab alone and ask for a reload", async () => {
    await renderFinalReview();
    selectRow(/ Goal Lions/);
    clickPlayer(6);
    expect(screen.queryByText(TAB_CONFLICT)).not.toBeInTheDocument();
    const ownRecord: object = JSON.parse(
      localStorage.getItem(REVIEW_ITEM) ?? "{}",
    );
    const foreignItem = JSON.stringify({
      ...ownRecord,
      writeToken: "another-tab",
    });
    localStorage.setItem(REVIEW_ITEM, foreignItem);

    clickPlayer(3);

    expect(localStorage.getItem(REVIEW_ITEM)).toBe(foreignItem);
    expect(screen.getByText(TAB_CONFLICT)).toBeInTheDocument();
    // The storage works, so nobody has to publish the match because of it.
    expect(
      screen.queryByText(/This browser cannot store your edits/),
    ).not.toBeInTheDocument();
  });

  it("survive a visit of another step, which pauses the video", async () => {
    const { setActive } = await renderFinalReview();
    selectRow(/Steal Sharks/);
    clickIn("Confirm");
    await startPlaying();

    setActive(false);
    expect(getVideo().paused).toBe(true);
    setActive(true);

    expect(getRows()).toContain(LATE_STEAL_ROW.replace(" Needs Review", ""));
    expect(LATE_STEAL.needsReview).toBe(true);
  });
});

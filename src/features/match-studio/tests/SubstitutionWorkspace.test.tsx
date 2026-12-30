import { act, fireEvent, render, screen, within } from "@testing-library/react";
import React, { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SubstitutionWorkspace } from "../components/SubstitutionWorkspace";
import type {
  StudioAnalysisDraft,
  StudioPresence,
  StudioProject,
  TeamSide,
} from "../types/studioEngineTypes";
import { setGoalkeeper } from "../utils/lineupUtils";
import type { StudioProjectEdits } from "../utils/projectEditUtils";
import {
  createAnalyzedProject,
  createDraft,
  createDraftEvent,
  createPresence,
  createStartingPresences,
  createVisualHint,
} from "./fixtures/draftFixtures";
import {
  getVideo,
  installMediaElement,
  playTo,
  scrubTo,
  startPlaying,
} from "./fixtures/mediaElement";
import {
  createEngineClientMock,
  createStitchedState,
  getLineupId,
  getTestVideoUrl,
  PROJECT_ID,
  type EngineClientMock,
} from "./fixtures/studioFixtures";
import {
  changeField,
  clickCaps,
  clickText,
  getCap,
  getPanel,
} from "./fixtures/studioInteractions";
import { WATER_POLO_EVENT_IDS as IDS } from "./fixtures/waterPoloCatalog";

const SET_STARTERS = "Set Starting 7";
const UNDO = "Undo Last Change";
const EDIT_TIME = "Edit Time";
const SAVE_TIME = "Save Time";
const TIME_FIELD = "New time in the video";

let client: EngineClientMock;
let media: ReturnType<typeof installMediaElement>;
const onEdit = vi.fn<(changes: StudioProjectEdits) => void>();

interface OpenWorkspaceProps {
  initial: StudioProject;
  draft: StudioAnalysisDraft;
  isActive?: boolean;
}

/** Keeps the edits like the open project does. */
const OpenWorkspace: React.FC<OpenWorkspaceProps> = ({
  initial,
  draft,
  isActive = true,
}) => {
  const [project, setProject] = useState(initial);
  return (
    <SubstitutionWorkspace
      client={client}
      project={project}
      draft={draft}
      isActive={isActive}
      onEdit={(changes) => {
        onEdit(changes);
        setProject((current) => ({ ...current, ...changes }));
      }}
    />
  );
};

const renderWorkspace = async (
  project: Partial<StudioProject> = {},
  draft: Partial<StudioAnalysisDraft> = {},
) => {
  const props = {
    initial: createAnalyzedProject(project),
    draft: createDraft(draft),
  };
  const { rerender } = render(<OpenWorkspace {...props} />);
  // The address of the video needs a token.
  await act(async () => {});
  return {
    setActive: (isActive: boolean) =>
      rerender(<OpenWorkspace {...props} isActive={isActive} />),
    /** Shows the draft of a new analysis. */
    setDraft: (changes: Partial<StudioAnalysisDraft>) =>
      rerender(<OpenWorkspace {...props} draft={createDraft(changes)} />),
  };
};

/** Both teams have their starters in the first period. */
const withStarters = (changes: Partial<StudioProject> = {}) => ({
  presences: [
    ...createStartingPresences("home"),
    ...createStartingPresences("guest"),
  ],
  ...changes,
});

const getTeam = (teamName = "Lions") => within(getPanel(teamName));

/** Clicks a button on the board of a team. */
const clickOnBoard = (name: string, teamName = "Lions") =>
  clickText(name, getPanel(teamName));

/** Cap numbers in a part of the board of the home team. */
const getCaps = (groupName: string) =>
  within(getTeam().getByRole("group", { name: groupName }))
    .getAllByText(/^Player\d+$/)
    .map(({ textContent }) => Number(textContent.replace(/^\D+/, "")));

const getEditedPresences = (): StudioPresence[] =>
  onEdit.mock.lastCall?.[0].presences ?? [];

/** When a player is in the water by the last edit. */
const getIntervals = (capNumber: number, side: TeamSide = "home") =>
  getEditedPresences()
    .filter(
      ({ matchLineupId }) => matchLineupId === getLineupId(side, capNumber),
    )
    .map(({ timeInVideoSec, timeOutVideoSec }) => [
      timeInVideoSec,
      timeOutVideoSec,
    ]);

const clickInLog = (label: string, buttonName: string) =>
  clickText(buttonName, screen.getByLabelText(label));

const getLogLabels = () =>
  within(getPanel(/^Substitutions of Period/))
    .queryAllByRole("listitem")
    .map((item) => item.getAttribute("aria-label"));

beforeEach(() => {
  media = installMediaElement();
  client = createEngineClientMock();
  onEdit.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("starting lineup of a period", () => {
  it("offers nothing to copy when the last period is empty", async () => {
    await renderWorkspace();
    scrubTo(630);

    expect(getTeam().getByText("Copy P1 ending 7")).toBeDisabled();
  });

  it("begins with the goalkeeper and takes seven players", async () => {
    await renderWorkspace({
      goalkeepersByPeriod: setGoalkeeper({}, 1, "home", getLineupId("home", 1)),
    });
    const team = getTeam();
    expect(team.getByText("White caps")).toBeInTheDocument();
    expect(team.getByText("Chosen 1/7")).toBeInTheDocument();
    expect(getCap(1)).toHaveAttribute("aria-pressed", "true");
    expect(getCap(1)).toHaveTextContent("GK");

    clickCaps(2, 3, 4, 5, 6, 7);

    expect(team.getByText("Chosen 7/7")).toBeInTheDocument();
    expect(getCap(8)).toBeDisabled();
    clickCaps(7);
    expect(getCap(8)).toBeEnabled();
  });

  it("is in the water for the whole period", async () => {
    await renderWorkspace();
    clickCaps(1, 8);

    clickOnBoard(SET_STARTERS);

    expect(getEditedPresences()).toHaveLength(2);
    expect(getEditedPresences()[0]).toEqual({
      id: expect.any(String),
      matchLineupId: getLineupId("home", 1),
      periodNumber: 1,
      timeInVideoSec: 10,
      timeOutVideoSec: 580,
      timeIn: "2026-12-05T10:00:10Z",
      timeOut: "2026-12-05T10:09:40Z",
      confidence: 1,
      source: "manual_studio",
    });
    expect(getCaps("In the water")).toEqual([1, 8]);
    expect(getCaps("Bench")).toEqual([2, 3, 4, 5, 6, 7, 9, 10]);
    expect(getTeam().getByText("Active 2/7")).toBeInTheDocument();
    // The other team is not affected.
    const otherTeam = getTeam("Sharks");
    expect(otherTeam.getByText("Blue caps")).toBeInTheDocument();
    expect(otherTeam.getByText("Chosen 0/7")).toBeInTheDocument();
    expect(otherTeam.getByText(SET_STARTERS)).toBeDisabled();
  });

  it("copies the last lineup without players who are disqualified", async () => {
    await renderWorkspace(withStarters(), {
      events: [createDraftEvent(IDS.redCard, "home", 4, 500)],
    });
    scrubTo(630);

    clickOnBoard("Copy P1 ending 7");
    expect(getTeam().getByText("Chosen 6/7")).toBeInTheDocument();
    expect(getCap(4)).toBeDisabled();
    expect(getCap(4)).toHaveTextContent("DQ");
    clickCaps(8);
    clickOnBoard(SET_STARTERS);

    expect(
      getEditedPresences().filter(({ periodNumber }) => periodNumber === 2),
    ).toHaveLength(7);
    expect(getIntervals(4)).toEqual([[10, 580]]);
    expect(getIntervals(5)).toEqual([
      [10, 580],
      [620, 1190],
    ]);
    expect(getIntervals(8)).toEqual([[620, 1190]]);
  });

  it("copies the last lineup with the goalkeeper of the new period", async () => {
    await renderWorkspace({
      goalkeepersByPeriod: setGoalkeeper(
        setGoalkeeper({}, 1, "home", getLineupId("home", 9)),
        2,
        "home",
        getLineupId("home", 1),
      ),
      presences: createStartingPresences("home", [9, 2, 3, 4, 5, 6, 7]),
    });
    scrubTo(630);

    clickOnBoard("Copy P1 ending 7");

    expect(getTeam().getByText("Chosen 7/7")).toBeInTheDocument();
    expect(getCap(1)).toHaveAttribute("aria-pressed", "true");
    expect(getCap(9)).toHaveAttribute("aria-pressed", "false");
  });

  it("leaves out a chosen player whom a new analysis disqualifies", async () => {
    const { setDraft } = await renderWorkspace();
    scrubTo(630);
    clickCaps(1, 4, 8);
    expect(getTeam().getByText("Chosen 3/7")).toBeInTheDocument();

    setDraft({ events: [createDraftEvent(IDS.redCard, "home", 4, 300)] });

    expect(getTeam().getByText("Chosen 2/7")).toBeInTheDocument();
    expect(getCap(4)).toHaveAttribute("aria-pressed", "false");
    expect(getCap(4)).toBeDisabled();
    clickOnBoard(SET_STARTERS);
    expect(
      getEditedPresences().map(({ matchLineupId }) => matchLineupId),
    ).toEqual([getLineupId("home", 1), getLineupId("home", 8)]);
  });

  it("can be entered again", async () => {
    await renderWorkspace(withStarters());

    clickOnBoard("Clear P1");

    expect(getTeam().getByText("Chosen 0/7")).toBeInTheDocument();
    expect(getEditedPresences()).toHaveLength(7);
    clickText(UNDO);
    expect(getTeam().getByText("Active 7/7")).toBeInTheDocument();
  });
});

describe("substitutions", () => {
  it("swaps two players with two clicks at the same moment", async () => {
    await renderWorkspace(withStarters());
    scrubTo(199);
    // The video plays on between two updates of the position.
    getVideo().currentTime = 200.1234;

    clickCaps(4);
    expect(getCap(4)).toHaveAttribute("aria-pressed", "true");
    expect(getCap(8)).toHaveAttribute("title", "Leo Player8 · Swap with #4");
    clickCaps(8);

    expect(getIntervals(4)).toEqual([[10, 200.123]]);
    expect(getIntervals(8)).toEqual([[200.123, 580]]);
    const [outgoing, incoming] = [4, 8].map((capNumber) =>
      getEditedPresences().find(
        ({ matchLineupId }) => matchLineupId === getLineupId("home", capNumber),
      ),
    );
    expect(outgoing?.timeOut).toBe("2026-12-05T10:03:20.123000Z");
    expect(incoming?.timeIn).toBe(outgoing?.timeOut);
    expect(getLogLabels()).toEqual(["Lions #4 → #8"]);
    playTo(201);
    expect(getCaps("In the water")).toEqual([1, 2, 3, 5, 6, 7, 8]);
    expect(getTeam().getByText("Active 7/7")).toBeInTheDocument();
  });

  it("takes a player out and sends another one in later", async () => {
    await renderWorkspace(withStarters());
    scrubTo(200);
    expect(getTeam().getByText("Remove (Out)")).toBeDisabled();

    clickCaps(4);
    clickOnBoard("Remove #4 (Out)");
    expect(getTeam().getByText("Active 6/7")).toBeInTheDocument();
    scrubTo(230);
    clickCaps(8);

    expect(getIntervals(4)).toEqual([[10, 200]]);
    expect(getIntervals(8)).toEqual([[230, 580]]);
    expect(getTeam().getByText("Active 7/7")).toBeInTheDocument();
    expect(getLogLabels()).toEqual(["Lions #4 out", "Lions #8 in"]);
  });

  it("takes a disqualified player out at the time of the foul", async () => {
    const events = [
      createDraftEvent(IDS.exclusion, "home", 4, 50),
      createDraftEvent(IDS.penaltyCommitted, "home", 4, 200),
      createDraftEvent(IDS.exclusion, "home", 4, 250),
    ];
    await renderWorkspace(withStarters(), { events });
    scrubTo(290);
    expect(getCap(4)).toHaveTextContent("DQ");
    expect(getTeam().getByText("Active 6/7")).toBeInTheDocument();

    clickOnBoard("Out at DQ (4:10.0)");

    expect(getIntervals(4)).toEqual([[10, 250]]);
    expect(getCaps("Bench")).toContain(4);
    expect(getCap(4)).toBeDisabled();
    // The substitute comes after the penalty time.
    scrubTo(380);
    clickCaps(8);
    expect(getIntervals(8)).toEqual([[380, 580]]);
  });

  it("shows how long an excluded player is missing", async () => {
    await renderWorkspace(withStarters(), {
      events: [createDraftEvent(IDS.exclusion, "home", 4, 290)],
    });
    scrubTo(291);
    expect(getCap(4)).toHaveTextContent("EX 17s");
    expect(getTeam().getByText("Active 6/7")).toBeInTheDocument();

    // The timeout stops the clock.
    scrubTo(330);
    expect(getCap(4)).toHaveTextContent("EX 8s");
    scrubTo(368);

    expect(getCap(4)).not.toHaveTextContent("EX");
    expect(getTeam().getByText("Active 7/7")).toBeInTheDocument();
  });

  it("marks too few and too many players in the water", async () => {
    await renderWorkspace(withStarters());
    scrubTo(200);
    const team = getTeam();
    expect(team.getByText("Active 7/7").className).toContain("emerald");

    clickCaps(4);
    clickOnBoard("Remove #4 (Out)");
    expect(team.getByText("Active 6/7").className).toContain("amber");
    clickCaps(8, 9);

    expect(team.getByText("Active 8/7").className).toContain("red");
  });

  it("explains on the board why a change is not possible", async () => {
    await renderWorkspace(withStarters());
    scrubTo(590);

    clickCaps(8);

    const message = "There is no play time left for a change at this moment.";
    expect(getTeam().getByRole("alert")).toHaveTextContent(message);
    expect(getTeam("Sharks").queryByRole("alert")).not.toBeInTheDocument();
    expect(onEdit).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("forgets a selected player with another click", async () => {
    await renderWorkspace(withStarters());

    clickCaps(4, 5);
    expect(getCap(4)).toHaveAttribute("aria-pressed", "false");
    expect(getCap(5)).toHaveAttribute("aria-pressed", "true");
    clickCaps(5);

    expect(getCap(5)).toHaveAttribute("aria-pressed", "false");
  });

  it("only shows the team that is analyzed", async () => {
    await renderWorkspace({ mode: "single_team", singleTeamSide: "guest" });

    expect(screen.getByRole("region", { name: "Sharks" })).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Lions" }),
    ).not.toBeInTheDocument();
  });
});

describe("substitution log", () => {
  const presences = [
    ...createStartingPresences("home", [1, 2, 3, 5, 6, 7]),
    createPresence("home", 4, 10, 400),
    createPresence("home", 8, 400, 580),
    ...createStartingPresences("guest", [1, 2, 3, 5, 6, 7]),
    createPresence("guest", 4, 10, 200),
    createPresence("guest", 9, 200, 580),
  ];
  const HOME_SWAP = "Lions #4 → #8";

  it("lists both teams in time order and shows a moment again", async () => {
    await renderWorkspace({ presences });
    expect(getLogLabels()).toEqual(["Sharks #4 → #9", HOME_SWAP]);

    clickInLog(HOME_SWAP, "6:40.0");

    expect(getVideo().currentTime).toBe(400);
  });

  it("follows the period of the video", async () => {
    await renderWorkspace({ presences });

    scrubTo(630);

    expect(getPanel("Substitutions of Period 2")).toHaveTextContent(
      "No substitutions in this period yet.",
    );
  });

  it("moves a substitution to a typed time", async () => {
    await renderWorkspace({ presences });

    clickInLog(HOME_SWAP, EDIT_TIME);
    expect(screen.getByLabelText(TIME_FIELD)).toHaveValue("6:40.0");
    changeField(TIME_FIELD, "6:3x");
    expect(screen.getByText(SAVE_TIME)).toBeDisabled();
    fireEvent.submit(screen.getByLabelText(TIME_FIELD));
    expect(onEdit).not.toHaveBeenCalled();
    changeField(TIME_FIELD, "6:35.5");
    clickText(SAVE_TIME);

    expect(getIntervals(4)).toEqual([[10, 395.5]]);
    expect(getIntervals(8)).toEqual([[395.5, 580]]);
    expect(screen.getByLabelText(HOME_SWAP)).toHaveTextContent("6:35.5");
    expect(screen.queryByLabelText(TIME_FIELD)).not.toBeInTheDocument();
    expect(
      screen.getByText("Last change: Time of #4 → #8 (Lions, P1)"),
    ).toBeInTheDocument();
  });

  it("explains a time that is not possible", async () => {
    await renderWorkspace({ presences });
    clickInLog(HOME_SWAP, EDIT_TIME);

    changeField(TIME_FIELD, "10:00");
    clickText(SAVE_TIME);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Choose a time from 0:10.1 to 9:39.9.",
    );
    expect(onEdit).not.toHaveBeenCalled();
  });

  it("moves a substitution to the moment of the video", async () => {
    await renderWorkspace({ presences });
    scrubTo(420.25);
    clickInLog(HOME_SWAP, EDIT_TIME);

    clickText("Use Video Time");

    expect(getIntervals(8)).toEqual([[420.25, 580]]);
  });

  it.each([
    ["Cancel", () => clickText("Cancel")],
    ["an unchanged time", () => clickText(SAVE_TIME)],
    [
      "Escape",
      () =>
        fireEvent.keyDown(screen.getByLabelText(TIME_FIELD), {
          key: "Escape",
        }),
    ],
  ])("changes nothing with %s", async (_case, close) => {
    await renderWorkspace({ presences });
    clickInLog(HOME_SWAP, EDIT_TIME);

    close();

    expect(screen.queryByLabelText(TIME_FIELD)).not.toBeInTheDocument();
    expect(onEdit).not.toHaveBeenCalled();
  });

  it("deletes a substitution and takes changes back one by one", async () => {
    await renderWorkspace({ presences });
    expect(screen.getByText(UNDO)).toBeDisabled();

    clickInLog(HOME_SWAP, "Delete");
    expect(getIntervals(4)).toEqual([[10, 580]]);
    expect(getIntervals(8)).toEqual([]);
    scrubTo(100);
    clickCaps(5, 10);
    expect(getLogLabels()).toEqual(["Lions #5 → #10", "Sharks #4 → #9"]);

    clickText(UNDO);
    expect(getLogLabels()).toEqual(["Sharks #4 → #9"]);
    expect(
      screen.getByText("Last change: Delete #4 → #8 (Lions, P1)"),
    ).toBeInTheDocument();
    clickText(UNDO);

    expect(getEditedPresences()).toEqual(presences);
    expect(screen.getByText(UNDO)).toBeDisabled();
  });
});

describe("missed substitutions", () => {
  const events = [
    createDraftEvent(IDS.goal, "home", 8, 200, { actionCode: "Г" }),
    createDraftEvent(IDS.goal, "guest", 9, 450, { actionCode: "Г" }),
  ];

  it("lead to the moment and disappear with the correction", async () => {
    await renderWorkspace(withStarters(), { events });
    const panel = within(getPanel("Missed Substitutions (2)"));
    const [first] = panel.getAllByRole("listitem");
    expect(first).toHaveTextContent("On bench");
    expect(first).toHaveTextContent("#8");
    expect(first).toHaveTextContent("P1 3:20.0");

    fireEvent.click(within(first).getByText("Seek −3s"));
    expect(getVideo().currentTime).toBe(197);
    clickCaps(7, 8);

    expect(getPanel("Missed Substitutions (1)")).toBeInTheDocument();
  });

  it("can be visited one after the other", async () => {
    await renderWorkspace(withStarters(), { events });
    const previous = screen.getByText(/Previous Warning/);
    const next = screen.getByText(/Next Warning/);
    expect(previous).toBeDisabled();

    fireEvent.click(next);
    expect(getVideo().currentTime).toBe(197);
    fireEvent.click(next);
    expect(getVideo().currentTime).toBe(447);
    expect(next).toBeDisabled();
    fireEvent.click(previous);

    expect(getVideo().currentTime).toBe(197);
  });

  it("leave out the team that is not analyzed", async () => {
    // Such a draft was made before the project was limited to one team.
    await renderWorkspace(
      withStarters({ mode: "single_team", singleTeamSide: "guest" }),
      { events },
    );

    const [warning, ...others] = within(
      getPanel("Missed Substitutions (1)"),
    ).getAllByRole("listitem");
    expect(warning).toHaveTextContent("Guest #9");
    expect(others).toEqual([]);
  });

  it("are the ones of the engine until players are entered", async () => {
    const [event] = events;
    await renderWorkspace(
      {},
      {
        events: [],
        offCameraSubstitutionWarnings: [
          {
            eventId: event.id,
            teamSide: "home",
            matchLineupId: getLineupId("home", 8),
            capNumber: 8,
            periodNumber: 1,
            videoTimeSec: 200,
            actionCode: "UNKNOWN",
            reason: "DISQUALIFIED",
            message: "Test",
          },
        ],
      },
    );
    expect(screen.getByText("Disqualified")).toBeInTheDocument();

    clickCaps(1);
    clickOnBoard(SET_STARTERS);

    expect(
      screen.getByText(/No contradictions between the protocol/),
    ).toBeInTheDocument();
  });
});

describe("review video", () => {
  it("skips dead time, but not after a jump into it", async () => {
    await renderWorkspace(withStarters());
    await startPlaying();
    // The same live region has to announce every change.
    const status = screen.getByText("In play").closest("output");
    playTo(100.2);
    expect(getVideo().currentTime).toBe(157);

    clickText("Timeout 5:57");
    expect(getVideo().currentTime).toBe(357);
    expect(status).toHaveTextContent(/^Dead time until 6:00$/);
    clickText("−5s");
    clickText("−5s");
    playTo(348);
    expect(getVideo().currentTime).toBe(348);

    const skip = screen.getByText(/^Skip Dead Time/);
    expect(skip).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(skip);
    expect(skip).toHaveAttribute("aria-pressed", "false");
  });

  it("jumps between the periods from every place that shows them", async () => {
    await renderWorkspace(withStarters());
    const strip = within(screen.getByRole("region", { name: "Quick jumps" }));
    expect(strip.getByText("Goal 2:37")).toBeVisible();

    fireEvent.click(strip.getByText("P2"));
    expect(getVideo().currentTime).toBe(620);
    expect(getTeam().getByText(/Who starts period 2/)).toBeInTheDocument();
    expect(strip.getByText("Goal 12:37")).toBeVisible();
    expect(strip.queryByText("Goal 2:37")).not.toBeInTheDocument();
    clickOnBoard("P1", "Sharks");

    expect(getVideo().currentTime).toBe(10);
    expect(getTeam().getByText("P1")).toHaveAttribute("aria-pressed", "true");
  });

  it("changes its speed and moves by a few seconds", async () => {
    await renderWorkspace();
    scrubTo(50);

    clickText("+5s");
    clickText("−1s");
    clickText("1.5x");

    expect(getVideo()).toMatchObject({ currentTime: 54, playbackRate: 1.5 });
    expect(screen.getByText("0:54.0")).toBeInTheDocument();
    expect(screen.getByText("1.5x")).toHaveAttribute("aria-pressed", "true");
  });

  it("obeys the keyboard, also after a click on a cap", async () => {
    await renderWorkspace(withStarters());
    scrubTo(50);
    fireEvent.mouseDown(getCap(4));
    clickCaps(4);

    fireEvent.keyDown(document.body, { key: " " });
    expect(screen.getByText("Pause")).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: "ArrowRight", shiftKey: true });
    expect(getVideo().currentTime).toBe(55);
    expect(getCap(4)).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(getCap(4)).toHaveAttribute("aria-pressed", "false");
  });

  it("leaves the keys to the field of a time", async () => {
    await renderWorkspace(withStarters());
    scrubTo(200);
    clickCaps(4, 8);
    clickText(EDIT_TIME);
    const field = screen.getByLabelText(TIME_FIELD);

    fireEvent.keyDown(field, { key: " " });
    fireEvent.keyDown(field, { key: "ArrowLeft" });

    expect(media.play).not.toHaveBeenCalled();
    expect(getVideo().currentTime).toBe(200);
  });

  it("pauses when another step is opened", async () => {
    const { setActive } = await renderWorkspace();
    await startPlaying();

    setActive(false);
    expect(getVideo().paused).toBe(true);
    setActive(true);

    expect(getVideo().paused).toBe(true);
  });

  it("can be loaded again after a failure", async () => {
    await renderWorkspace();
    const video = getVideo();
    expect(video.src).toBe(getTestVideoUrl("media-token"));
    await act(async () => fireEvent.error(video));
    await act(async () => fireEvent.error(video));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The review video cannot be played.",
    );

    await act(async () => clickText("Reload Video"));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(client.createMediaToken).toHaveBeenCalledTimes(3);
  });

  it("is still shown if the draft knows no periods", async () => {
    await renderWorkspace(
      { stitchState: createStitchedState({ segmentMap: null }) },
      { timeAnchors: [] },
    );

    expect(getVideo()).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The draft does not tell where the periods are.",
    );
    expect(
      screen.queryByRole("region", { name: "Lions" }),
    ).not.toBeInTheDocument();
  });

  it.each<
    [string, Partial<StudioProject>, Partial<StudioAnalysisDraft>, string]
  >([
    [
      "all the space without a board",
      { stitchState: createStitchedState({ segmentMap: null }) },
      { timeAnchors: [] },
      "grid-cols-1",
    ],
    [
      "the space beside one board",
      { mode: "single_team", singleTeamSide: "home" },
      {},
      "grid-cols-[minmax(0,1fr)_minmax(0,3.4fr)]",
    ],
    [
      "the space between two boards",
      {},
      {},
      "grid-cols-[minmax(0,1fr)_minmax(0,2.4fr)_minmax(0,1fr)]",
    ],
  ])("takes %s", async (_case, project, draft, columns) => {
    await renderWorkspace(project, draft);

    expect(getVideo().closest(".grid")).toHaveClass(columns);
  });
});

describe("hints of the video", () => {
  const TITLE = /^Seen in Video While on Bench/;
  const visualSubstitutionHints = [
    createVisualHint(9, 420, { capConfidence: 0.876, eventName: "Bad Pass" }),
    createVisualHint(8, 200),
  ];

  it("stand apart from the missed substitutions", async () => {
    await renderWorkspace(withStarters(), { visualSubstitutionHints });

    const panel = getPanel("Seen in Video While on Bench (2)");
    const [first, second] = within(panel).getAllByRole("listitem");
    expect(first).toHaveTextContent(
      "Visual · 92%Home #8 · Steal · P1 3:20.0Seek −3s",
    );
    expect(first).toHaveAttribute(
      "title",
      "The video shows #8, who is on the bench.",
    );
    expect(second).toHaveTextContent("Visual · 88%Home #9 · Bad Pass");
    expect(getPanel("Missed Substitutions (0)")).not.toContainElement(panel);
    expect(screen.getByText(/Next Warning/)).toBeDisabled();

    clickText("Seek −3s", first);
    expect(getVideo().currentTime).toBe(197);
  });

  it("disappear as soon as the substitution is entered", async () => {
    await renderWorkspace(withStarters(), { visualSubstitutionHints });
    scrubTo(195);

    clickCaps(4, 8);
    expect(getPanel(TITLE)).toHaveTextContent("Seen in Video While on Bench (1)");
    scrubTo(400);
    clickCaps(5, 9);

    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
    clickText(UNDO);
    expect(getPanel(TITLE)).toBeInTheDocument();
  });

  it("leave out the team that is not analyzed", async () => {
    await renderWorkspace(
      withStarters({ mode: "single_team", singleTeamSide: "guest" }),
      { visualSubstitutionHints },
    );

    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
  });

  it("are missing in the draft of an older engine", async () => {
    await renderWorkspace(withStarters(), {
      visualSubstitutionHints: undefined,
    });

    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
  });
});

describe("quick jumps", () => {
  it("also lead to a goal of the protocol without a stoppage", async () => {
    await renderWorkspace(withStarters(), {
      events: [createDraftEvent(IDS.goal, "home", 4, 220)],
    });
    const strip = within(
      screen.getByRole("region", { name: "Quick jumps" }),
    );
    expect(strip.getByText("Goal 2:37")).toHaveAttribute(
      "title",
      "Jumps to 3 seconds before the restart",
    );
    const jump = strip.getByText("Goal 3:40");
    expect(jump).toHaveAttribute("title", expect.stringContaining("protocol"));

    fireEvent.click(jump);

    expect(getVideo().currentTime).toBe(220);
  });
});

describe("Loupe of the substitutions", () => {
  const PAUSE_HINT = "Pause video to use 4K/6.2K Loupe";
  const SELECT = "Select Loupe Area";
  const SAVE = "Save as Re-entry Box";
  const ZOOM = "Zoom Re-entry Box";
  const CLEAR_BOX = "Clear Re-entry Box";
  const AREA = "Loupe area on the video";
  const ITEM = `tta-match-studio-reentry-box:${PROJECT_ID}`;
  const BOX = { x: 0.7, y: 0.6, w: 0.3, h: 0.4 };

  const settle = (action: () => void) => act(async () => action());
  /** Without a pointer, the middle of the frame is selected. */
  const selectMiddle = async () => {
    clickText(SELECT);
    await settle(() => fireEvent.click(screen.getByLabelText(AREA)));
  };
  const getLastCrop = () => client.fetchNativeCrop.mock.lastCall?.[2];
  const getMarks = () => document.querySelectorAll("rect");

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal(
      "URL",
      Object.assign(URL, {
        createObjectURL: () => "blob:crop",
        revokeObjectURL: vi.fn(),
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("only works while the video is paused", async () => {
    localStorage.setItem(ITEM, JSON.stringify(BOX));
    await renderWorkspace(withStarters());
    expect(screen.queryByText(PAUSE_HINT)).not.toBeInTheDocument();
    expect(screen.getByText(SELECT)).toBeEnabled();
    expect(screen.getByText(ZOOM)).toBeEnabled();

    await startPlaying();

    expect(screen.getByText(PAUSE_HINT)).toBeInTheDocument();
    expect(screen.getByText(SELECT)).toBeDisabled();
    expect(screen.getByText(ZOOM)).toBeDisabled();
    expect(client.fetchNativeCrop).not.toHaveBeenCalled();
  });

  it("enlarges a selected area of the frame that is shown", async () => {
    await renderWorkspace(withStarters());
    scrubTo(200);

    await selectMiddle();

    expect(getLastCrop()).toMatchObject({
      x: 0.4,
      y: 0.4,
      w: 0.2,
      h: 0.2,
      videoTimeSec: 200,
    });
    expect(
      screen.getByAltText("Original video at 3:20.0"),
    ).toBeInTheDocument();
  });

  it("marks the area only around its own moment", async () => {
    await renderWorkspace(withStarters());
    scrubTo(200);
    await selectMiddle();
    clickText(SELECT);
    const markCount = getMarks().length;
    expect(markCount).toBeGreaterThan(0);

    scrubTo(200.4);
    expect(getMarks()).toHaveLength(markCount);
    scrubTo(201);

    expect(getMarks().length).toBeLessThan(markCount);
  });

  it("keeps the re-entry box for later moments and visits", async () => {
    await renderWorkspace(withStarters());
    expect(screen.getByText(SAVE)).toBeDisabled();
    expect(screen.getByText(ZOOM)).toBeDisabled();
    expect(screen.queryByText(CLEAR_BOX)).not.toBeInTheDocument();
    await selectMiddle();

    clickText(SAVE);
    const middle = { x: 0.4, y: 0.4, w: 0.2, h: 0.2 };
    expect(JSON.parse(localStorage.getItem(ITEM) ?? "")).toEqual(middle);
    expect(screen.getByText(SAVE)).toBeDisabled();
    // The browser may be a little ahead of the last update of the position.
    scrubTo(299);
    getVideo().currentTime = 300.25;
    await settle(() => clickText(ZOOM));

    expect(getLastCrop()).toMatchObject({ ...middle, videoTimeSec: 300.25 });
    expect(client.fetchNativeCrop).toHaveBeenCalledTimes(2);
  });

  it("starts with the box of the last visit and can forget it", async () => {
    localStorage.setItem(ITEM, JSON.stringify(BOX));
    await renderWorkspace(withStarters());
    scrubTo(200);
    await settle(() => clickText(ZOOM));
    expect(getLastCrop()).toMatchObject(BOX);

    clickText(CLEAR_BOX);

    expect(localStorage.getItem(ITEM)).toBeNull();
    expect(screen.getByText(ZOOM)).toBeDisabled();
    expect(screen.queryByText(CLEAR_BOX)).not.toBeInTheDocument();
    // The image stays until it is closed as well.
    clickText("Clear");
    expect(screen.queryByAltText(/^Original video/)).not.toBeInTheDocument();
    expect(screen.queryByText("Clear")).not.toBeInTheDocument();
  });

  it("goes on without the storage and says so", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Full", "QuotaExceededError");
    });
    await renderWorkspace(withStarters());
    await selectMiddle();

    clickText(SAVE);

    expect(
      screen.getByText(/This browser cannot store the re-entry box/),
    ).toBeInTheDocument();
    await settle(() => clickText(ZOOM));
    expect(client.fetchNativeCrop).toHaveBeenCalledTimes(2);
    clickText(CLEAR_BOX);
    expect(screen.queryByText(/cannot store/)).not.toBeInTheDocument();
  });

  it("can store the same box again after a failure", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await renderWorkspace(withStarters());
    await selectMiddle();
    vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
      throw new DOMException("Full", "QuotaExceededError");
    });
    clickText(SAVE);
    expect(screen.getByText(/cannot store the re-entry box/)).toBeVisible();
    expect(localStorage.getItem(ITEM)).toBeNull();
    expect(screen.getByText(SAVE)).toBeEnabled();

    clickText(SAVE);

    expect(JSON.parse(localStorage.getItem(ITEM) ?? "null")).toEqual({
      x: 0.4,
      y: 0.4,
      w: 0.2,
      h: 0.2,
    });
    expect(screen.queryByText(/cannot store/)).not.toBeInTheDocument();
    // There is nothing left to store.
    expect(screen.getByText(SAVE)).toBeDisabled();
  });

  it("warns until the stored box could be removed", async () => {
    const WARNING =
      /could not remove the stored re-entry box, so it may come back after a reload/;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    localStorage.setItem(ITEM, JSON.stringify(BOX));
    await renderWorkspace(withStarters());
    const removeItem = vi
      .spyOn(Storage.prototype, "removeItem")
      .mockImplementation(() => {
        throw new DOMException("Blocked", "SecurityError");
      });

    clickText(CLEAR_BOX);
    expect(screen.getByText(WARNING)).toBeVisible();
    clickText(CLEAR_BOX);
    expect(screen.getByText(WARNING)).toBeVisible();
    expect(removeItem).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(ITEM)).toBe(JSON.stringify(BOX));
    // The box is still there, so it can still be used.
    expect(screen.getByText(ZOOM)).toBeEnabled();
    removeItem.mockRestore();
    clickText(CLEAR_BOX);

    expect(localStorage.getItem(ITEM)).toBeNull();
    expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
    expect(screen.queryByText(CLEAR_BOX)).not.toBeInTheDocument();
    expect(screen.getByText(ZOOM)).toBeDisabled();
  });

  it("tells both that a box is not stored and that the old one may come back", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    localStorage.setItem(ITEM, JSON.stringify(BOX));
    await renderWorkspace(withStarters());
    await selectMiddle();
    const refuse = () => {
      throw new DOMException("Blocked", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(refuse);
    clickText(SAVE);
    expect(screen.getByText(/cannot store the re-entry box/)).toBeVisible();

    clickText(CLEAR_BOX);

    expect(screen.getByText(/could not remove the stored/)).toBeVisible();
    expect(screen.getByText(/cannot store the re-entry box/)).toBeVisible();
  });

  it.each([
    { action: SAVE, storedX: 0.4 },
    { action: CLEAR_BOX, storedX: undefined },
  ])(
    "keeps the warning of a failed removal after a failed save until $action succeeds",
    async ({ action, storedX }) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      localStorage.setItem(ITEM, JSON.stringify(BOX));
      await renderWorkspace(withStarters());
      await selectMiddle();
      const refuse = () => {
        throw new DOMException("Blocked", "SecurityError");
      };
      const spies = [
        vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse),
        vi.spyOn(Storage.prototype, "removeItem").mockImplementation(refuse),
      ];
      clickText(CLEAR_BOX);
      expect(screen.getByText(/could not remove the stored/)).toBeVisible();

      clickText(SAVE);

      // The old box is still stored, and the new one is not.
      expect(localStorage.getItem(ITEM)).toBe(JSON.stringify(BOX));
      expect(screen.getByText(/could not remove the stored/)).toBeVisible();
      expect(screen.getByText(/cannot store the re-entry box/)).toBeVisible();

      for (const spy of spies) spy.mockRestore();
      clickText(action);

      const stored: { x: number } | null = JSON.parse(
        localStorage.getItem(ITEM) ?? "null",
      );
      expect(stored?.x).toBe(storedX);
      expect(screen.queryByText(/could not remove/)).not.toBeInTheDocument();
      expect(screen.queryByText(/cannot store/)).not.toBeInTheDocument();
    },
  );

  it("forgets a failed removal once another box is stored", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    localStorage.setItem(ITEM, JSON.stringify(BOX));
    await renderWorkspace(withStarters());
    vi.spyOn(Storage.prototype, "removeItem").mockImplementationOnce(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    clickText(CLEAR_BOX);
    expect(screen.getByText(/could not remove the stored/)).toBeVisible();
    await selectMiddle();

    clickText(SAVE);

    expect(screen.queryByText(/could not remove/)).not.toBeInTheDocument();
    expect(localStorage.getItem(ITEM)).toContain('"x":0.4');
  });

  it("stops selecting with Escape before it forgets the player", async () => {
    await renderWorkspace(withStarters());
    clickCaps(4);
    clickText(SELECT);
    expect(screen.getByLabelText(AREA)).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: "Escape" });
    // A key that is held down does not go on with the player.
    fireEvent.keyDown(document.body, { key: "Escape", repeat: true });
    expect(screen.queryByLabelText(AREA)).not.toBeInTheDocument();
    expect(getCap(4)).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(getCap(4)).toHaveAttribute("aria-pressed", "false");
  });
});

import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NewProjectCreator } from "../components/NewProjectCreator";
import { sportService } from "../../../services/sportService";
import { studioBackendService } from "../../../services/studioBackendService";
import { tournamentService } from "../../../services/tournamentService";
import { formatMatchSchedule } from "../../tournaments/utils/tournamentHelpers";
import type { MatchStudioSnapshotResponse } from "../types/studioEngineTypes";
import {
  createEngineClientMock,
  createProject,
  PROJECT_ID,
  type EngineClientMock,
} from "./fixtures/studioFixtures";
import {
  changeField,
  clickButton,
  clickButtonAndSettle,
} from "./fixtures/studioInteractions";

vi.mock("../../../services/sportService", () => ({
  sportService: { getSports: vi.fn() },
}));
vi.mock("../../../services/tournamentService", () => ({
  tournamentService: { getTournaments: vi.fn(), getTournamentMatches: vi.fn() },
}));
vi.mock("../../../services/studioBackendService", () => ({
  studioBackendService: { getStudioSnapshot: vi.fn() },
}));

const SCHEDULED_AT = "2026-12-05T10:00:00Z";
const player = { id: "player-1", number: 1 };
const teams = { home: { name: "Lions" }, guest: { name: "Sharks" } };
const dualSnapshot: MatchStudioSnapshotResponse = {
  teams,
  homeLineup: [player],
  guestLineup: [player],
};

let client: EngineClientMock;
const onCreated = vi.fn();
const onCancel = vi.fn();

const renderCreator = async () => {
  const view = render(
    <NewProjectCreator
      client={client}
      onCreated={onCreated}
      onCancel={onCancel}
    />,
  );
  await act(async () => {});
  return view;
};

const choose = async (label: string, value: string) => {
  await act(async () => changeField(label, value));
};

const chooseMatch = async (snapshot: MatchStudioSnapshotResponse) => {
  vi.mocked(studioBackendService.getStudioSnapshot).mockResolvedValue(snapshot);
  const view = await renderCreator();
  await choose("Tournament", "tournament-1");
  await choose("Match", "match-1");
  return view;
};

const getCreateButton = () =>
  screen.getByRole("button", { name: "Create Project" });

interface HeldCreation {
  succeed: () => void;
  fail: () => void;
}

/** Keeps the creation of a project running until the test ends it. */
const holdCreation = (): HeldCreation => {
  const held: HeldCreation = { succeed: () => {}, fail: () => {} };
  client.createProject.mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        held.succeed = () => resolve(createProject());
        held.fail = () => reject(new Error("Too late."));
      }),
  );
  return held;
};

beforeEach(() => {
  client = createEngineClientMock();
  vi.mocked(sportService.getSports).mockResolvedValue([
    {
      id: "sport-1",
      name: "Water Polo",
      shortName: "WP",
      defaultConfigId: "config-1",
    },
  ]);
  vi.mocked(tournamentService.getTournaments).mockResolvedValue([
    { id: "tournament-1", name: "Sample Cup" },
    { id: "tournament-2", name: " " },
  ]);
  vi.mocked(tournamentService.getTournamentMatches).mockResolvedValue([
    {
      id: "match-1",
      matchNumber: "17",
      homeTeamName: "Lions",
      guestTeamName: "Sharks",
      scheduledAt: SCHEDULED_AT,
    },
  ]);
});

describe("NewProjectCreator", () => {
  it("leads from the sport to the match", async () => {
    await renderCreator();
    expect(tournamentService.getTournaments).toHaveBeenCalledWith("");
    expect(screen.getByLabelText("Match")).toBeDisabled();
    expect(screen.getByRole("option", { name: "Unnamed" })).toBeInTheDocument();

    await choose("Sport (optional)", "sport-1");
    expect(tournamentService.getTournaments).toHaveBeenLastCalledWith(
      "sport-1",
    );
    await choose("Tournament", "tournament-1");

    expect(tournamentService.getTournamentMatches).toHaveBeenCalledWith(
      "tournament-1",
    );
    expect(
      screen.getByRole("option", {
        name: `Match #17 · Lions vs Sharks · ${formatMatchSchedule(SCHEDULED_AT)}`,
      }),
    ).toBeInTheDocument();
    expect(getCreateButton()).toBeDisabled();
  });

  it("creates a dual-team project from the unchanged snapshot", async () => {
    await chooseMatch(dualSnapshot);
    expect(studioBackendService.getStudioSnapshot).toHaveBeenCalledWith(
      "match-1",
      expect.any(AbortSignal),
    );
    expect(screen.getByLabelText("Dual-Team")).toBeChecked();

    await clickButtonAndSettle("Create Project");

    expect(client.createProject).toHaveBeenCalledExactlyOnceWith(
      {
        studioSnapshot: dualSnapshot,
        mode: "dual_team",
        singleTeamSide: null,
      },
      expect.anything(),
    );
    expect(onCreated).toHaveBeenCalledExactlyOnceWith(PROJECT_ID);
  });

  it("allows to analyze only one of two teams", async () => {
    await chooseMatch(dualSnapshot);

    fireEvent.click(screen.getByLabelText("Single-Team (Guest)"));
    await clickButtonAndSettle("Create Project");

    expect(client.createProject).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "single_team", singleTeamSide: "guest" }),
      expect.anything(),
    );
  });

  it("explains the single-team mode when one lineup is missing", async () => {
    await chooseMatch({ ...dualSnapshot, guestLineup: [] });

    expect(
      screen.getByText(
        "Only Lions has a lineup, so the project uses the Single-Team (Home) mode.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    await clickButtonAndSettle("Create Project");

    expect(client.createProject).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "single_team", singleTeamSide: "home" }),
      expect.anything(),
    );
  });

  it("blocks a match without any lineup", async () => {
    await chooseMatch({ teams, homeLineup: [], guestLineup: [] });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Neither team has a lineup for this match, so a project cannot be created.",
    );
    expect(getCreateButton()).toBeDisabled();
  });

  it("forgets the match when another tournament is chosen", async () => {
    await chooseMatch(dualSnapshot);

    await choose("Tournament", "tournament-2");

    expect(screen.getByLabelText("Match")).toHaveValue("");
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(getCreateButton()).toBeDisabled();
  });

  it("explains why the project was not created", async () => {
    client.createProject.mockRejectedValueOnce(
      new Error("The sport is not supported."),
    );
    await chooseMatch(dualSnapshot);

    await clickButtonAndSettle("Create Project");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The sport is not supported.",
    );
    expect(onCreated).not.toHaveBeenCalled();
    await clickButtonAndSettle("Create Project");

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(onCreated).toHaveBeenCalledTimes(1);
  });

  it.each(["succeed", "fail"] as const)(
    "opens nothing when the creation ends (%s) after the user has left",
    async (outcome) => {
      const creation = holdCreation();
      const { unmount } = await chooseMatch(dualSnapshot);
      clickButton("Create Project");
      expect(screen.getByRole("button", { name: "Creating…" })).toBeDisabled();

      unmount();
      await act(async () => creation[outcome]());

      expect(client.createProject.mock.calls[0][1]?.signal?.aborted).toBe(true);
      expect(onCreated).not.toHaveBeenCalled();
    },
  );

  it("tries to load the snapshot again", async () => {
    await renderCreator();
    vi.mocked(studioBackendService.getStudioSnapshot)
      .mockRejectedValueOnce(new Error("Forbidden"))
      .mockResolvedValue(dualSnapshot);
    await choose("Tournament", "tournament-1");
    await choose("Match", "match-1");
    expect(screen.getByRole("alert")).toHaveTextContent("Forbidden");

    await clickButtonAndSettle("Retry");

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(getCreateButton()).toBeEnabled();
  });

  it("says when there is nothing to choose from", async () => {
    vi.mocked(tournamentService.getTournaments).mockResolvedValue([]);

    await renderCreator();

    expect(
      screen.getByRole("option", { name: "No tournaments found" }),
    ).toBeInTheDocument();
  });

  it("can be closed", async () => {
    await renderCreator();

    clickButton("Close");

    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

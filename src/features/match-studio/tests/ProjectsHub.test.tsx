import { act, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectsHub } from "../components/ProjectsHub";
import { StudioConfirmProvider } from "../components/StudioConfirmProvider";
import { sportService } from "../../../services/sportService";
import { tournamentService } from "../../../services/tournamentService";
import { formatMatchSchedule } from "../../tournaments/utils/tournamentHelpers";
import type { StudioProjectSummary } from "../types/studioEngineTypes";
import {
  createEngineClientMock,
  createSummary,
  PROJECT_ID,
  type EngineClientMock,
} from "./fixtures/studioFixtures";
import {
  clickButton,
  clickButtonAndSettle,
} from "./fixtures/studioInteractions";

vi.mock("../../../services/sportService", () => ({
  sportService: { getSports: vi.fn() },
}));
vi.mock("../../../services/tournamentService", () => ({
  tournamentService: { getTournaments: vi.fn(), getTournamentMatches: vi.fn() },
}));

const REVIEW_ITEM = `tta-match-studio-review:${PROJECT_ID}`;
const REENTRY_ITEM = `tta-match-studio-reentry-box:${PROJECT_ID}`;

let client: EngineClientMock;
const onOpenProject = vi.fn();

const renderHub = async (projects: StudioProjectSummary[] = []) => {
  client.listProjects.mockResolvedValue(projects);
  render(
    <StudioConfirmProvider>
      <ProjectsHub client={client} onOpenProject={onOpenProject} />
    </StudioConfirmProvider>,
  );
  await waitFor(() =>
    expect(screen.queryByText("Loading projects...")).not.toBeInTheDocument(),
  );
};

const getProjectRow = () =>
  within(screen.getByRole("row", { name: /Lions vs Sharks/ }));

beforeEach(() => {
  localStorage.clear();
  client = createEngineClientMock();
  vi.mocked(sportService.getSports).mockResolvedValue([]);
  vi.mocked(tournamentService.getTournaments).mockResolvedValue([]);
});

describe("ProjectsHub", () => {
  it("invites to create the first project", async () => {
    await renderHub();

    expect(
      screen.getByText("No projects yet. Create one from a tournament match."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows what is still missing in a new project", async () => {
    await renderHub([createSummary()]);

    const row = getProjectRow();
    expect(row.getByText("Match #17")).toBeInTheDocument();
    expect(row.getByText("Sample Cup")).toBeInTheDocument();
    expect(
      row.getByText(formatMatchSchedule(createSummary().scheduledAt)),
    ).toBeInTheDocument();
    expect(row.getByText("Dual-Team")).toBeInTheDocument();
    expect(row.getByRole("cell", { name: "3" })).toBeInTheDocument();
    expect(row.getByText("No protocol")).toBeInTheDocument();
    expect(row.getAllByText("Not Started")).toHaveLength(2);
    expect(row.queryByText("Stale")).not.toBeInTheDocument();
    expect(row.queryByText("Draft")).not.toBeInTheDocument();
  });

  it("shows the results and running jobs of a project", async () => {
    await renderHub([
      createSummary({
        mode: "single_team",
        singleTeamSide: "guest",
        hasProtocol: true,
        stitchStatus: "completed",
        totalDurationSec: 3723,
        isStale: true,
        analysisStatus: "processing",
        analysisProgressPercent: 35,
        hasDraft: true,
      }),
    ]);

    const row = getProjectRow();
    expect(row.getByText("Single-Team (Guest)")).toBeInTheDocument();
    expect(row.getByText("Protocol")).toBeInTheDocument();
    expect(row.getByText("Completed")).toBeInTheDocument();
    expect(row.getByText("1:02:03")).toBeInTheDocument();
    expect(row.getByText("Stale")).toBeInTheDocument();
    expect(row.getByText("Processing 35%")).toBeInTheDocument();
    expect(row.getByText("Draft")).toBeInTheDocument();
  });

  it("opens a project", async () => {
    await renderHub([createSummary()]);

    clickButton("Open Lions vs Sharks");

    expect(onOpenProject).toHaveBeenCalledExactlyOnceWith(PROJECT_ID);
  });

  it("explains a failed request and tries again", async () => {
    client.listProjects.mockRejectedValueOnce(new Error("Cannot reach it."));
    await renderHub([createSummary()]);
    expect(screen.getByRole("alert")).toHaveTextContent("Cannot reach it.");

    await clickButtonAndSettle("Retry");

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("Lions vs Sharks")).toBeInTheDocument();
  });

  it("keeps the list visible while it is refreshed", async () => {
    await renderHub([createSummary()]);
    const answers: ((projects: StudioProjectSummary[]) => void)[] = [];
    client.listProjects.mockImplementation(
      () => new Promise((resolve) => answers.push(resolve)),
    );

    clickButton("Refresh");
    expect(screen.getByText("Lions vs Sharks")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeDisabled();
    await act(async () => answers[0]([]));

    expect(screen.queryByText("Lions vs Sharks")).not.toBeInTheDocument();
  });

  it("deletes a project only after a confirmation", async () => {
    localStorage.setItem(REVIEW_ITEM, "edits");
    localStorage.setItem(REENTRY_ITEM, "box");
    await renderHub([createSummary()]);

    clickButton("Delete Lions vs Sharks");
    const dialog = screen.getByRole("dialog", { name: "Delete Project" });
    expect(dialog).toHaveTextContent("The original clips stay on the disk.");
    clickButton("Cancel");
    expect(client.deleteProject).not.toHaveBeenCalled();
    expect(localStorage.getItem(REVIEW_ITEM)).toBe("edits");

    clickButton("Delete Lions vs Sharks");
    client.listProjects.mockResolvedValue([]);
    await clickButtonAndSettle("Delete Project");

    expect(client.deleteProject).toHaveBeenCalledExactlyOnceWith(PROJECT_ID);
    expect(screen.queryByText("Lions vs Sharks")).not.toBeInTheDocument();
    expect(localStorage.getItem(REVIEW_ITEM)).toBeNull();
    expect(localStorage.getItem(REENTRY_ITEM)).toBeNull();
  });

  it("explains why a project cannot be deleted", async () => {
    client.deleteProject.mockRejectedValue(
      new Error("The project is being stitched; cancel that first."),
    );
    localStorage.setItem(REVIEW_ITEM, "edits");
    await renderHub([createSummary()]);

    clickButton("Delete Lions vs Sharks");
    await clickButtonAndSettle("Delete Project");

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The project is being stitched; cancel that first.",
    );
    expect(screen.getByText("Lions vs Sharks")).toBeInTheDocument();
    expect(client.listProjects).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(REVIEW_ITEM)).toBe("edits");
  });

  it("locks every project until its own deletion is settled", async () => {
    const rejections: ((err: Error) => void)[] = [];
    client.deleteProject.mockImplementation(
      () => new Promise((_resolve, reject) => rejections.push(reject)),
    );
    await renderHub([
      createSummary(),
      createSummary({ projectId: "second", homeTeamName: "Bears" }),
    ]);
    const getOpenButton = (team: string) =>
      screen.getByRole("button", { name: `Open ${team} vs Sharks` });

    for (const team of ["Lions", "Bears"]) {
      clickButton(`Delete ${team} vs Sharks`);
      await clickButtonAndSettle("Delete Project");
    }
    expect(getOpenButton("Lions")).toBeDisabled();
    expect(getOpenButton("Bears")).toBeDisabled();

    await act(async () => rejections[0](new Error("Still running.")));
    expect(getOpenButton("Lions")).toBeEnabled();
    expect(getOpenButton("Bears")).toBeDisabled();

    await act(async () => rejections[1](new Error("Still running.")));
    expect(getOpenButton("Bears")).toBeEnabled();
  });

  it("opens and closes the project creator", async () => {
    await renderHub();

    await clickButtonAndSettle("New Project");
    expect(
      screen.getByRole("region", { name: "New Project" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New Project" })).toBeDisabled();
    clickButton("Close");

    expect(
      screen.queryByRole("region", { name: "New Project" }),
    ).not.toBeInTheDocument();
  });
});

import { render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { KeyPlayersPanel } from "../components/KeyPlayersPanel";
import type { StudioProject } from "../types/studioEngineTypes";
import {
  createClip,
  createProject,
  createSnapshot,
  getLineupId,
} from "./fixtures/studioFixtures";
import {
  changeField,
  changeSelect,
  clickButton,
} from "./fixtures/studioInteractions";

const onEdit = vi.fn();

const Harness = ({ initialProject }: { initialProject: StudioProject }) => {
  const [project, setProject] = useState(initialProject);
  return (
    <KeyPlayersPanel
      project={project}
      onEdit={(changes) => {
        onEdit(changes);
        setProject((current) => ({ ...current, ...changes }));
      }}
    />
  );
};

const renderPanel = (project = createProject()) =>
  render(<Harness initialProject={project} />);

const getGoalkeeperSelect = (period: number, side: "Home" | "Guest") =>
  within(screen.getByRole("group", { name: `Period ${period}` })).getByLabelText(
    `${side} goalkeeper`,
  );

describe("KeyPlayersPanel", () => {
  it("lists goalkeepers first and marks them", () => {
    const { homeLineup } = createSnapshot();
    const [goalkeeper, ...fieldPlayers] = homeLineup;
    renderPanel(
      createProject({
        studioSnapshot: createSnapshot({
          homeLineup: [...fieldPlayers, { ...goalkeeper, number: 13 }],
        }),
      }),
    );

    const options = within(getGoalkeeperSelect(1, "Home")).getAllByRole(
      "option",
    );

    expect(options.map(({ textContent }) => textContent)).toEqual([
      "Not set",
      "#13 Leo Player1 (GK)",
      "#2 Leo Player2",
      "#3 Leo Player3",
      "#4 Leo Player4",
      "#5 Leo Player5",
    ]);
  });

  it("fills the empty periods with the suggested goalkeepers", () => {
    renderPanel();
    expect(
      screen.getByText(
        "Suggested by the goalkeeper position: Home #1 Leo Player1, Guest #1 Finn Player1.",
      ),
    ).toBeInTheDocument();

    clickButton("Use Suggested Goalkeepers");

    expect(getGoalkeeperSelect(1, "Home")).toHaveValue(getLineupId("home", 1));
    expect(getGoalkeeperSelect(2, "Guest")).toHaveValue(
      getLineupId("guest", 1),
    );
    expect(
      screen.queryByRole("button", { name: "Use Suggested Goalkeepers" }),
    ).not.toBeInTheDocument();
  });

  it("copies the choice of period 1 to all periods", () => {
    renderPanel();
    const copyButton = screen.getByRole("button", {
      name: "Copy Period 1 to all periods",
    });
    expect(copyButton).toBeDisabled();

    const substitute = getLineupId("home", 4);
    const select = getGoalkeeperSelect(1, "Home");
    changeSelect(select, substitute);
    clickButton("Copy Period 1 to all periods");

    expect(getGoalkeeperSelect(2, "Home")).toHaveValue(substitute);
    expect(onEdit).toHaveBeenLastCalledWith({
      goalkeepersByPeriod: {
        "1": {
          homeGoalkeeperLineupId: substitute,
          guestGoalkeeperLineupId: null,
        },
        "2": {
          homeGoalkeeperLineupId: substitute,
          guestGoalkeeperLineupId: null,
        },
      },
    });
  });

  describe("with a clip of the shootout", () => {
    const { sportConfiguration } = createSnapshot();
    const project = createProject({
      studioSnapshot: createSnapshot({
        sportConfiguration: { ...sportConfiguration, periodsCount: 4 },
      }),
      periodClips: [createClip(1, 0), createClip(5, 0)],
    });

    it("offers the goalkeepers of period 5 as well", () => {
      renderPanel(project);
      expect(
        screen
          .getAllByRole("group", { name: /^Period/ })
          .map((group) => group.querySelector("legend")?.textContent),
      ).toEqual(["Period 1", "Period 2", "Period 3", "Period 4", "Period 5"]);

      clickButton("Use Suggested Goalkeepers");

      expect(getGoalkeeperSelect(5, "Home")).toHaveValue(
        getLineupId("home", 1),
      );
    });

    it("copies the choice of period 1 to period 5", () => {
      renderPanel(project);
      const substitute = getLineupId("home", 4);
      changeSelect(getGoalkeeperSelect(1, "Home"), substitute);

      clickButton("Copy Period 1 to all periods");

      expect(getGoalkeeperSelect(5, "Home")).toHaveValue(substitute);
    });
  });

  it("removes a goalkeeper again", () => {
    renderPanel();
    const select = getGoalkeeperSelect(2, "Guest");

    changeSelect(select, getLineupId("guest", 1));
    changeSelect(select, "");

    expect(onEdit).toHaveBeenLastCalledWith({
      goalkeepersByPeriod: {
        "2": { homeGoalkeeperLineupId: null, guestGoalkeeperLineupId: null },
      },
    });
  });

  it("sets the optional captains", () => {
    renderPanel();

    changeField("Home captain (optional)", getLineupId("home", 4));
    expect(onEdit).toHaveBeenLastCalledWith({
      homeCaptainLineupId: getLineupId("home", 4),
    });
    changeField("Guest captain (optional)", getLineupId("guest", 5));
    changeField("Guest captain (optional)", "");

    expect(onEdit).toHaveBeenLastCalledWith({ guestCaptainLineupId: null });
    expect(
      screen.getByText(/A timeout is credited to the captain/),
    ).toBeInTheDocument();
  });

  it("disables the selects of a team without a lineup", () => {
    renderPanel(
      createProject({ studioSnapshot: createSnapshot({ guestLineup: [] }) }),
    );

    expect(getGoalkeeperSelect(1, "Guest")).toBeDisabled();
    expect(screen.getByLabelText("Guest captain (optional)")).toBeDisabled();
    expect(getGoalkeeperSelect(1, "Home")).toBeEnabled();
    expect(
      screen.getByText(
        "Suggested by the goalkeeper position: Home #1 Leo Player1.",
      ),
    ).toBeInTheDocument();
  });
});

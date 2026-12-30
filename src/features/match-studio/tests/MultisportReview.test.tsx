import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KeyPlayersPanel } from "../components/KeyPlayersPanel";
import type { StudioDraftEvent } from "../types/studioEngineTypes";
import {
  getRows,
  NOW,
  renderFinalReview,
  selectRow,
} from "./fixtures/finalReview";
import { installMediaElement } from "./fixtures/mediaElement";
import { createProject, createSnapshot } from "./fixtures/studioFixtures";
import {
  changeField,
  clickText,
  getPanel,
} from "./fixtures/studioInteractions";
import {
  COURTBALL_IDS as IDS,
  createCourtballEvent,
  createCourtballPair,
  createCourtballSnapshot,
  createLegacyCourtballSnapshot,
} from "./fixtures/syntheticSport";

/** Match Studio with a sport that the code has never heard of. */

const LEAD = "Led to a goal";
const FIELD_MAP = "Field Location Map";
const studioSnapshot = createCourtballSnapshot({
  sportConfiguration: {
    ...createSnapshot().sportConfiguration,
    shotMap: '<svg viewBox="0 0 100 50"><rect width="100" height="50"/></svg>',
  },
});

const openReview = (events: StudioDraftEvent[]) =>
  renderFinalReview({ draft: { events }, project: { studioSnapshot } });

const openMaps = async (events: StudioDraftEvent[], row: RegExp) => {
  await openReview(events);
  clickText("Show Maps");
  selectRow(row);
};

/** Puts the selected event beside the middle of the field, in both directions. */
const placeOnField = () => {
  for (const key of ["ArrowUp", "ArrowRight", "ArrowRight"]) {
    fireEvent.keyDown(screen.getByLabelText(FIELD_MAP), { key });
  }
};
const getPlace = () => screen.queryByText(/^X:/)?.textContent;
const getStatus = () => within(getPanel("Spatial Maps")).getByRole("status");
const showGoalMap = () =>
  clickText("Goal", screen.getByRole("group", { name: "Map" }));

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  installMediaElement();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("final review of another sport", () => {
  const PAIR = createCourtballPair(IDS.basket, IDS.basketAgainst, 100);

  it("tells the two sides of a goal apart in the list and in the inspector", async () => {
    await openReview(PAIR);

    expect(getRows()).toEqual([
      "P1 1:40.0 4 Basket Lions Protocol",
      "P1 1:40.0 5 Basket Conceded Sharks Protocol",
    ]);
    selectRow(/ Basket Lions/);
    const options = within(screen.getByLabelText("Event Definition"))
      .getAllByRole("option")
      .map(({ textContent }) => textContent);
    expect(options.filter((name) => name.includes("Basket"))).toEqual([
      "Basket",
      "Basket Conceded",
      "Long Basket",
      "Long Basket Against",
      "Own Basket",
    ]);
    expect(
      screen.getByText("⇄ Basket Conceded #5 · Sharks"),
    ).toBeInTheDocument();
  });

  it("never lets a goal of any value lead to a goal", async () => {
    await openReview([
      createCourtballEvent(IDS.pass, "home", 4, 100, { isLeadToGoal: true }),
    ]);
    selectRow(/Pass/);
    expect(screen.getByLabelText(LEAD)).toBeChecked();

    changeField("Event Definition", IDS.longBasket);

    expect(screen.getByLabelText(LEAD)).not.toBeChecked();
    expect(screen.getByLabelText(LEAD)).toBeDisabled();
  });

  it("places the events of a pair on both maps", async () => {
    await openMaps(PAIR, / Basket Lions/);
    expect(getStatus()).toHaveTextContent(
      "Basket Conceded #5 of the other team will be updated to the mirrored position.",
    );
    placeOnField();
    showGoalMap();
    expect(getStatus()).toHaveTextContent(/same shot location/);
    fireEvent.click(screen.getByLabelText(/shot/i, { selector: "button" }));

    selectRow(/Basket Conceded/);

    expect(screen.getByText(/50(\.00)?%.*50(\.00)?%/)).toBeInTheDocument();
    clickText("Field", screen.getByRole("group", { name: "Map" }));
    expect(getPlace()).toBe("X: 45% | Y: 40%");
  });

  it("leaves the field alone for a pair that only shares the shot map", async () => {
    await openMaps(
      createCourtballPair(IDS.longBasket, IDS.longBasketAgainst, 100),
      / Long Basket Lions/,
    );
    expect(getStatus()).toHaveTextContent(/keeps its own field position/);

    placeOnField();
    selectRow(/Long Basket Against/);

    expect(getPlace()).toBeUndefined();
  });

  it("finds the partner of an event by the time and the pairs of the match", async () => {
    await openMaps(
      [
        createCourtballEvent(IDS.interception, "home", 4, 100),
        createCourtballEvent(IDS.badThrow, "guest", 5, 101),
      ],
      /Interception/,
    );
    expect(getStatus()).toHaveTextContent(/^Bad Throw #5 .*mirrored position/);

    placeOnField();
    selectRow(/Bad Throw/);

    expect(getPlace()).toBe("X: 45% | Y: 40%");
  });

  it("opens an older project, which knows no pairs and no new rules", async () => {
    await renderFinalReview({
      draft: {
        events: [
          createCourtballEvent(IDS.interception, "home", 4, 100),
          createCourtballEvent(IDS.badThrow, "guest", 5, 101),
        ],
      },
      project: {
        studioSnapshot: createLegacyCourtballSnapshot({
          sportConfiguration: studioSnapshot.sportConfiguration,
        }),
      },
    });
    clickText("Show Maps");
    selectRow(/Interception/);

    expect(getStatus()).toHaveTextContent(
      "The other team has no paired event.",
    );
  });
});

describe("key players of a team without a goalkeeper", () => {
  it("suggests nobody and marks nobody", () => {
    render(
      <KeyPlayersPanel
        project={createProject({ studioSnapshot })}
        onEdit={vi.fn()}
      />,
    );

    expect(
      screen.queryByText("Use Suggested Goalkeepers"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: /\(GK\)/ }),
    ).not.toBeInTheDocument();
  });
});

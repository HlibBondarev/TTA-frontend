import { configureStore } from "@reduxjs/toolkit";
import { act, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { studioBackendService } from "../../../services/studioBackendService";
import { MatchStudioView } from "../components/MatchStudioView";
import { createStudioEngineClient } from "../services/studioEngineClient";
import {
  loadStudioConnection,
  saveStudioConnection,
} from "../utils/studioConnectionStorage";
import navigationReducer from "../../../store/slices/navigationSlice";
import {
  createAnalyzedProject,
  createDraft,
  createGoalPair,
} from "./fixtures/draftFixtures";
import { NOW } from "./fixtures/finalReview";
import { installMediaElement } from "./fixtures/mediaElement";
import {
  createEngineClientMock,
  createSnapshot,
  createSummary,
  getLineupId,
  MATCH_ID,
  type EngineClientMock,
} from "./fixtures/studioFixtures";
import {
  changeField,
  clickButton,
  clickButtonAndSettle,
  clickText,
} from "./fixtures/studioInteractions";

vi.mock("../services/studioEngineClient", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../services/studioEngineClient")
  >()),
  createStudioEngineClient: vi.fn(),
}));

const CAPTAIN_LABEL = "Home captain (optional)";

let client: EngineClientMock;

const resizeTo = (width: number): void => {
  vi.stubGlobal("innerWidth", width);
  act(() => {
    globalThis.dispatchEvent(new Event("resize"));
  });
};

const renderView = async (width = 1440) => {
  vi.stubGlobal("innerWidth", width);
  const store = configureStore({
    reducer: { navigation: navigationReducer },
    preloadedState: { navigation: { currentView: "MATCH_STUDIO" as const } },
  });
  await act(async () => {
    render(
      <Provider store={store}>
        <MatchStudioView />
      </Provider>,
    );
  });
  return () => store.getState().navigation.currentView;
};

/** Opens the only project and changes it without saving. */
const openAndEditProject = async () => {
  await clickButtonAndSettle("Open Lions vs Sharks");
  changeField(CAPTAIN_LABEL, getLineupId("home", 4));
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  saveStudioConnection({
    baseUrl: "http://127.0.0.1:8000",
    apiKey: "test-key",
    isKeyRemembered: false,
  });
  client = createEngineClientMock();
  client.listProjects.mockResolvedValue([createSummary()]);
  vi.mocked(createStudioEngineClient).mockReset().mockReturnValue(client);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("MatchStudioView on a narrow screen", () => {
  it("asks for a desktop screen and does not contact the engine", async () => {
    const getView = await renderView(1023);

    expect(
      screen.getByText(/Match Studio requires a desktop screen \(≥ 1024px\)/),
    ).toBeInTheDocument();
    expect(createStudioEngineClient).not.toHaveBeenCalled();
    clickButton("Back to Menu");

    expect(getView()).toBe("HUB");
  });

  it("starts as soon as the window is wide enough", async () => {
    await renderView(1023);

    await act(async () => resizeTo(1024));

    expect(screen.getByText("Lions vs Sharks")).toBeInTheDocument();
    expect(
      screen.queryByText(/requires a desktop screen/),
    ).not.toBeInTheDocument();
  });

  it("hides an open project without losing its changes", async () => {
    await renderView();
    await openAndEditProject();

    resizeTo(800);
    expect(
      screen.getByRole("button", { name: "Back to Menu" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save Project" }),
    ).not.toBeInTheDocument();
    resizeTo(1440);

    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(screen.getByLabelText(CAPTAIN_LABEL)).toHaveValue(
      getLineupId("home", 4),
    );
  });
});

describe("MatchStudioView on a desktop screen", () => {
  it("shows the engine status and the saved projects", async () => {
    await renderView();

    expect(
      screen.getByRole("status", { name: "Local engine status" }),
    ).toHaveTextContent("Connected");
    expect(screen.getByText("Lions vs Sharks")).toBeInTheDocument();
  });

  it("leaves without a question while nothing would be lost", async () => {
    const getView = await renderView();
    await clickButtonAndSettle("Open Lions vs Sharks");

    await clickButtonAndSettle(/Back to Projects/);
    expect(screen.getByRole("region", { name: "Projects" })).toBeInTheDocument();
    clickButton(/Back to Menu/);

    expect(getView()).toBe("HUB");
  });

  it("asks before unsaved changes are lost", async () => {
    const getView = await renderView();
    await openAndEditProject();

    clickButton(/Back to Projects/);
    expect(
      screen.getByRole("dialog", { name: "Unsaved Changes" }),
    ).toBeInTheDocument();
    clickButton("Cancel");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

    clickButton(/Back to Menu/);
    expect(getView()).toBe("MATCH_STUDIO");
    clickButton("Leave Without Saving");

    expect(getView()).toBe("HUB");
  });

  it("publishes a match and goes to the tracked matches", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    installMediaElement();
    client.getProject.mockResolvedValue(createAnalyzedProject());
    client.getDraft.mockResolvedValue(
      createDraft({ events: createGoalPair(5, 100) }),
    );
    const { teams } = createSnapshot();
    const publish = vi
      .spyOn(studioBackendService, "publishMatchStudio")
      .mockResolvedValue({
        matchId: MATCH_ID,
        publishedTeamIds: [teams.home.id, teams.guest.id],
      });
    const getView = await renderView();
    await clickButtonAndSettle("Open Lions vs Sharks");
    await act(async () => clickText(/^4\. Final Review/));
    changeField("Temperature (°C)", "25");
    clickText(/Back to Projects/);
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Edits of the final review stay in this browser, but TTA does not have them.",
    );
    clickText("Cancel");

    clickText("Publish Match to TTA");
    await act(async () => clickText("Replace and Publish"));
    clickText("Go to My Tracked Matches");

    expect(publish).toHaveBeenCalledExactlyOnceWith(
      MATCH_ID,
      expect.objectContaining({ temperature: 25 }),
    );
    expect(getView()).toBe("MY_MATCHES");
  });

  it("blocks the workspace behind the settings dialog", async () => {
    await renderView();
    const settingsButton = screen.getByRole("button", {
      name: "Engine Settings",
    });

    clickButton("Engine Settings");
    expect(
      screen.getByRole("dialog", { name: "Local Engine Settings" }),
    ).toBeInTheDocument();
    expect(settingsButton.closest("[inert]")).not.toBeNull();
    clickButton("Close dialog");

    expect(settingsButton.closest("[inert]")).toBeNull();
  });

  it("closes the open project when another engine is chosen", async () => {
    await renderView();
    await clickButtonAndSettle("Open Lions vs Sharks");
    clickButton("Engine Settings");

    changeField("Engine URL", "http://127.0.0.1:9000");
    await clickButtonAndSettle("Save Settings");

    expect(screen.getByRole("region", { name: "Projects" })).toBeInTheDocument();
    expect(createStudioEngineClient).toHaveBeenLastCalledWith(
      expect.objectContaining({ baseUrl: "http://127.0.0.1:9000" }),
      expect.any(Function),
    );
  });

  it("keeps the open project and its changes when only the key changes", async () => {
    await renderView();
    await openAndEditProject();
    clickButton("Engine Settings");
    expect(screen.getByLabelText("Engine URL")).toBeDisabled();

    changeField("API Key", "new-key");
    await clickButtonAndSettle("Save Settings");

    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(loadStudioConnection()).toEqual({
      baseUrl: "http://127.0.0.1:8000",
      apiKey: "new-key",
      isKeyRemembered: false,
    });
  });

  it("asks for the key again after it was cleared", async () => {
    await renderView();
    clickButton("Engine Settings");

    await clickButtonAndSettle("Clear Key");

    expect(sessionStorage.getItem("tta-match-studio-api-key")).toBeNull();
    expect(
      screen.getByRole("status", { name: "Local engine status" }),
    ).toHaveTextContent("Auth Error");
  });
});

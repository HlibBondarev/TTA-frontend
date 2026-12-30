import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../../api/client";
import { db } from "../../../db/ttaDatabase";
import { reportService } from "../../../services/reportService";
import { installMediaElement } from "../../match-studio/tests/fixtures/mediaElement";
import {
  MatchReportModal,
  type MatchReportModalProps,
} from "../components/MatchReportModal";

vi.mock("../../../api/client", () => ({
  apiClient: { get: vi.fn() },
}));

const VIDEO_URL = "https://cdn.example.com/match.mp4";
const MATCH_ID = "match-1";
const TEAM_ID = "team-1";
const SVG =
  '<svg viewBox="0 0 600 1000" width="600" height="1000"><rect width="600" height="1000"/></svg>';
const EVENT = {
  id: "event-1",
  matchLineupId: "lineup-1",
  eventDefinitionId: "definition-1",
  eventName: "Shot",
  isPositive: true,
  periodNumber: 1,
  normalizedMatchTime: "00:03:00",
  playerNumber: 7,
  playerName: "Sam Forward",
  teamId: TEAM_ID,
  locationX: 60,
  locationY: 50,
  shotLocationX: 40,
  shotLocationY: 60,
  videoTimeSec: 200,
};

const onClose = vi.fn();

const renderReport = async (props: Partial<MatchReportModalProps> = {}) => {
  const createReport = (changes: Partial<MatchReportModalProps> = {}) => (
    <MatchReportModal
      isOpen
      matchId={MATCH_ID}
      teamId={TEAM_ID}
      playground={SVG}
      shotMap={SVG}
      reviewVideoUrl={VIDEO_URL}
      onClose={onClose}
      {...props}
      {...changes}
    />
  );
  const { rerender } = render(createReport());
  await screen.findByRole("button", { name: /Sam Forward/ });
  return (changes: Partial<MatchReportModalProps>) =>
    rerender(createReport(changes));
};

const openPlayer = async () => {
  fireEvent.click(screen.getByRole("button", { name: /Sam Forward/ }));
  await screen.findByText("Match Events Timeline");
};
const openMap = async (tab: "Field Map" | "Shot Map") => {
  fireEvent.click(screen.getByRole("button", { name: /Spatial Map/ }));
  fireEvent.click(await screen.findByRole("tab", { name: tab }));
  fireEvent.click(await screen.findByText("7"));
};

const getReport = () =>
  screen.getByText("Close Report").closest<HTMLElement>("dialog")!;
const getReportCard = () => getReport().firstElementChild;
const queryClip = () => screen.queryByRole("dialog", { name: "Video Clip" });
const getClipTrigger = () =>
  screen.getByRole("button", { name: "Watch clip: Shot at 03:00" });
/** The browser asks the dialog in the top layer to close, e.g. for the back gesture of a phone. */
const requestClose = () =>
  fireEvent(getReport(), new Event("cancel", { cancelable: true }));

beforeEach(async () => {
  await db.matches.clear();
  installMediaElement();
  vi.mocked(apiClient.get).mockRejectedValue(new Error("Offline"));
  vi.spyOn(reportService, "getTeamSummaryReport").mockResolvedValue([
    {
      matchLineupId: "lineup-1",
      firstName: "Sam",
      lastName: "Forward",
      number: 7,
      totalPositiveActions: 1,
    },
  ]);
  vi.spyOn(reportService, "getPlayerDetailedReport").mockResolvedValue({
    firstName: "Sam",
    lastName: "Forward",
    number: 7,
    events: [EVENT],
  });
  vi.spyOn(reportService, "getMatchEvents").mockResolvedValue([EVENT]);
  vi.spyOn(reportService, "getTeamLineup").mockResolvedValue([]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("clip above the report", () => {
  it("opens inside the report, after its card, which becomes inert", async () => {
    await renderReport();
    await openPlayer();
    expect(getReportCard()).not.toHaveAttribute("inert");

    fireEvent.click(getClipTrigger());

    const clip = queryClip();
    expect(clip?.parentElement).toBe(getReport());
    expect(clip).toBe(getReportCard()?.nextElementSibling);
    expect(getReportCard()).toHaveAttribute("inert");
    expect(clip).toHaveTextContent("#7 Sam Forward");
    expect(clip).toHaveTextContent("Starts at 03:18 · 2s before event");
    const video = screen.getByLabelText<HTMLVideoElement>("Video clip");
    fireEvent.loadedMetadata(video);
    expect(video).toHaveAttribute("src", VIDEO_URL);
    expect(video.currentTime).toBe(198);
  });

  it.each([
    [
      "Escape",
      () => fireEvent.keyDown(document.activeElement!, { key: "Escape" }),
    ],
    ["a close request of the browser", requestClose],
    [
      "its button",
      () => fireEvent.click(screen.getByRole("button", { name: "Close dialog" })),
    ],
  ])("closes alone with %s and returns the focus", async (_name, close) => {
    await renderReport();
    await openPlayer();
    fireEvent.click(getClipTrigger());
    expect(getClipTrigger()).not.toHaveFocus();

    close();

    expect(queryClip()).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(getReportCard()).not.toHaveAttribute("inert");
    expect(getClipTrigger()).toHaveFocus();
    requestClose();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("lets Escape through to nobody else", async () => {
    await renderReport();
    await openPlayer();
    fireEvent.click(getClipTrigger());

    // The browser sends no close request for a key that somebody has handled.
    expect(fireEvent.keyDown(document.activeElement!, { key: "Escape" })).toBe(
      false,
    );
  });

  it.each(["Field Map", "Shot Map"] as const)(
    "returns to the tooltip of the %s, however long it was open",
    async (tab) => {
      await renderReport();
      await openMap(tab);
      vi.useFakeTimers();
      const trigger = screen.getByRole("button", { name: "Watch Clip" });
      fireEvent.click(trigger);
      expect(queryClip()).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(60_000);
      });

      fireEvent.keyDown(document.activeElement!, { key: "Escape" });

      expect(queryClip()).not.toBeInTheDocument();
      expect(trigger).toBeInTheDocument();
      expect(trigger).toHaveFocus();
      expect(onClose).not.toHaveBeenCalled();
      vi.useRealTimers();
    },
  );

  it("closes when the report shows another match", async () => {
    const changeProps = await renderReport();
    await openPlayer();
    fireEvent.click(getClipTrigger());

    changeProps({ matchId: "match-2" });

    expect(queryClip()).not.toBeInTheDocument();
    expect(getReportCard()).not.toHaveAttribute("inert");
    await screen.findByRole("button", { name: /Sam Forward/ });
  });
});

describe("review video of the report", () => {
  const storeMatch = (reviewVideoUrl: string | null) =>
    db.matches.put({
      id: MATCH_ID,
      tournamentId: "tournament-1",
      homeTeamId: TEAM_ID,
      guestTeamId: "team-2",
      scheduledAt: "2026-12-05T10:00:00Z",
      matchNumber: null,
      venue: null,
      temperature: null,
      homeScore: 1,
      guestScore: 0,
      createdAt: "2026-12-05T10:00:00Z",
      reviewVideoUrl,
    });
  const queryTriggers = () => screen.queryAllByRole("button", { name: /^Watch/ });

  it.each([null, "", "javascript:alert(1)", "http://cdn.example.com/match.mp4"])(
    "offers no clips for the URL %s, whatever is stored",
    async (reviewVideoUrl) => {
      await storeMatch(VIDEO_URL);
      const getMatch = vi.spyOn(db.matches, "get");
      await renderReport({ reviewVideoUrl });
      await openPlayer();

      expect(queryTriggers()).toHaveLength(0);
      expect(getMatch).not.toHaveBeenCalled();
    },
  );

  it("is read from IndexedDB when the caller does not know it", async () => {
    await storeMatch(VIDEO_URL);
    await renderReport({ reviewVideoUrl: undefined });
    await openPlayer();

    expect(
      await screen.findByRole("button", { name: /^Watch clip/ }),
    ).toBeInTheDocument();
    expect(apiClient.get).not.toHaveBeenCalled();
  });

  it("is found even if the SVGs cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(db.tournaments, "get").mockRejectedValue(new Error("Broken"));
    await storeMatch(VIDEO_URL);
    await renderReport({ reviewVideoUrl: undefined, shotMap: null });
    await openPlayer();

    expect(
      await screen.findByRole("button", { name: /^Watch clip/ }),
    ).toBeInTheDocument();
  });

  it("offers no clips when nothing is stored either", async () => {
    await storeMatch(null);
    await renderReport({ reviewVideoUrl: undefined });
    await openPlayer();

    expect(queryTriggers()).toHaveLength(0);
  });
});

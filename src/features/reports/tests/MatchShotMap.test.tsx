import { act, render, screen, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { MatchShotMap } from "../components/MatchShotMap";
import type { GameEventResponse } from "../../../services/reportService";
import type { EventDefinitionLookup } from "../../../db/ttaDatabase";
import type { PlayVideoHandler } from "../utils/videoClipUtils";

describe("MatchShotMap Component", () => {
  const goalDefId = "def-goal";
  const sogDefId = "def-sog";
  const missDefId = "def-miss";

  const defaultSvgLayout = `<svg viewBox="0 0 615 248" width="615" height="248"><rect width="615" height="248" fill="blue"/></svg>`;

  const mockDefinitionsMap = new Map<string, EventDefinitionLookup>([
    [
      goalDefId,
      {
        id: goalDefId,
        sportId: "wp",
        name: "Goal",
        score: 1,
        shortName: "G",
        isPositive: true,
        isShot: true,
      },
    ],
    [
      sogDefId,
      {
        id: sogDefId,
        sportId: "wp",
        name: "Shot on Goal",
        shortName: "SOG",
        isPositive: true,
        isShot: true,
      },
    ],
    [
      missDefId,
      {
        id: missDefId,
        sportId: "wp",
        name: "Missed Shot",
        shortName: "MS",
        isPositive: false,
        isShot: true,
      },
    ],
  ]);

  const mockEvents: GameEventResponse[] = [
    {
      id: "event-goal",
      eventDefinitionId: goalDefId,
      isPositive: true,
      shotLocationX: 50,
      shotLocationY: 80,
      playerNumber: 7,
      playerName: "Forward",
      eventName: "Goal",
      periodNumber: 1,
      normalizedMatchTime: "02:15.000",
    },
    {
      id: "event-sog",
      eventDefinitionId: sogDefId,
      isPositive: true,
      shotLocationX: 30,
      shotLocationY: 60,
      playerNumber: 10,
      playerName: "Driver",
      eventName: "Shot on Goal",
      periodNumber: 2,
    },
    {
      id: "event-conceded",
      eventDefinitionId: goalDefId,
      isPositive: false,
      shotLocationX: 20,
      shotLocationY: 40,
      playerNumber: 1,
      playerName: "Keeper",
      eventName: "Conceded Goal",
      periodNumber: 3,
    },
    {
      id: "event-miss",
      eventDefinitionId: missDefId,
      isPositive: false,
      shotLocationX: 70,
      shotLocationY: 10,
      playerNumber: 5,
      playerName: "Center Back",
      eventName: "Missed Shot",
      periodNumber: 4,
    },
  ];

  it("returns null when shotMap SVG prop is omitted or empty", () => {
    const { container } = render(
      <MatchShotMap
        events={mockEvents}
        eventDefinitionsMap={mockDefinitionsMap}
      />,
    );

    expect(container.firstChild).toBeNull();
  });

  it("renders fallback unavailable message when safeSvg is non-empty but dimensions are missing", () => {
    const invalidDimensionsSvg = `<svg><rect width="100" height="50" /></svg>`;

    render(
      <MatchShotMap
        events={mockEvents}
        eventDefinitionsMap={mockDefinitionsMap}
        shotMap={invalidDimensionsSvg}
      />,
    );

    expect(screen.getByText("Shot map scheme unavailable")).toBeInTheDocument();
  });

  it("renders shotMap layout SVG and player number markers when shotMap is provided", () => {
    render(
      <MatchShotMap
        events={mockEvents}
        eventDefinitionsMap={mockDefinitionsMap}
        shotMap={defaultSvgLayout}
      />,
    );

    const svgCanvas = screen.getByLabelText("Match Shot Map");
    expect(svgCanvas).toBeInTheDocument();

    expect(screen.getByText("7")).toBeInTheDocument();
    expect(screen.getByText("10")).toBeInTheDocument();
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.getByText("5")).toBeInTheDocument();
  });

  it("renders sanitized custom shotMap SVG elements", () => {
    const customSvg = `<svg viewBox="0 0 615 248" onload="alert('xss')"><rect data-testid="custom-rect" width="615" height="248" fill="blue" onload="alert('xss2')"/></svg>`;

    render(
      <MatchShotMap
        events={mockEvents}
        eventDefinitionsMap={mockDefinitionsMap}
        shotMap={customSvg}
      />,
    );

    const rect = screen.getByTestId("custom-rect");
    const svgElement = rect.closest("svg");

    expect(rect).toBeInTheDocument();
    expect(rect).not.toHaveAttribute("onload");
    expect(svgElement).toBeInTheDocument();
    expect(svgElement).not.toHaveAttribute("onload");
  });

  it("shows tooltip with player name, period/time, and action details when a marker is clicked", () => {
    render(
      <MatchShotMap
        events={mockEvents}
        eventDefinitionsMap={mockDefinitionsMap}
        shotMap={defaultSvgLayout}
      />,
    );

    expect(screen.queryByText(/Forward/)).not.toBeInTheDocument();

    const markerText = screen.getByText("7");
    fireEvent.click(markerText);

    expect(screen.getByText(/Forward/)).toBeInTheDocument();
    expect(screen.getByText("Q1 02:15")).toBeInTheDocument();
    expect(screen.getByText("Goal")).toBeInTheDocument();
  });

  it("updates tooltip details on marker mouse enter", () => {
    render(
      <MatchShotMap
        events={mockEvents}
        eventDefinitionsMap={mockDefinitionsMap}
        shotMap={defaultSvgLayout}
      />,
    );

    const markerText10 = screen.getByText("10");
    fireEvent.mouseEnter(markerText10);

    expect(screen.getByText(/Driver/)).toBeInTheDocument();
    expect(screen.getByText("Q2")).toBeInTheDocument();
    expect(screen.getByText("Shot on Goal")).toBeInTheDocument();
  });

  it("clears active event tooltip when canvas background is clicked", () => {
    render(
      <MatchShotMap
        events={mockEvents}
        eventDefinitionsMap={mockDefinitionsMap}
        shotMap={defaultSvgLayout}
      />,
    );

    const markerText = screen.getByText("7");
    fireEvent.click(markerText);

    const tooltipHeader = screen.getByText(/Forward/);
    expect(tooltipHeader.closest(".invisible")).not.toBeInTheDocument();

    const svgCanvas = screen.getByLabelText("Match Shot Map");
    fireEvent.click(svgCanvas);

    expect(tooltipHeader.closest(".invisible")).toBeInTheDocument();
  });

  it("supports keyboard navigation (Enter and Space) and ARIA attributes on markers", () => {
    render(
      <MatchShotMap
        events={mockEvents}
        eventDefinitionsMap={mockDefinitionsMap}
        shotMap={defaultSvgLayout}
      />,
    );

    const markerBtn = screen.getByRole("button", {
      name: "Player #7 (Forward): Goal, Q1 02:15",
    });

    expect(markerBtn).toBeInTheDocument();
    expect(markerBtn).toHaveAttribute("tabindex", "0");

    const circle = markerBtn.querySelector("circle");
    expect(circle).toHaveClass("group-focus-visible:stroke-white");

    // Enter key opens tooltip
    fireEvent.keyDown(markerBtn, { key: "Enter" });
    expect(screen.getByText("Q1 02:15")).toBeInTheDocument();

    // Space key opens tooltip and prevents default scroll
    const markerBtn10 = screen.getByRole("button", {
      name: "Player #10 (Driver): Shot on Goal, Q2",
    });
    fireEvent.keyDown(markerBtn10, { key: " " });
    expect(screen.getByText("Shot on Goal")).toBeInTheDocument();
  });

  it("allows pointer selection of overlapping edge markers on small viewBox maps even when one is hovered", () => {
    const smallSvg = `<svg viewBox="0 0 10 10" width="10" height="10"><rect width="10" height="10" fill="blue"/></svg>`;
    const edgeEvents: GameEventResponse[] = [
      {
        id: "edge-event-1",
        eventDefinitionId: goalDefId,
        isPositive: true,
        shotLocationX: 100,
        shotLocationY: 50,
        playerNumber: 7,
        playerName: "Player Seven",
        eventName: "Goal",
        periodNumber: 1,
      },
      {
        id: "edge-event-2",
        eventDefinitionId: sogDefId,
        isPositive: true,
        shotLocationX: 100,
        shotLocationY: 50,
        playerNumber: 9,
        playerName: "Player Nine",
        eventName: "Shot on Goal",
        periodNumber: 1,
      },
    ];

    render(
      <MatchShotMap
        events={edgeEvents}
        eventDefinitionsMap={mockDefinitionsMap}
        shotMap={smallSvg}
      />,
    );

    const marker1 = screen.getByRole("button", {
      name: /Player #7/,
    });
    const marker2 = screen.getByRole("button", {
      name: /Player #9/,
    });

    expect(marker1).toBeInTheDocument();
    expect(marker2).toBeInTheDocument();

    // Hover marker 2
    fireEvent.mouseEnter(marker2);
    expect(screen.getByText("Shot on Goal")).toBeInTheDocument();

    // Move pointer from marker 2 to marker 1 and click marker 1
    fireEvent.mouseLeave(marker2);
    fireEvent.mouseEnter(marker1);
    fireEvent.click(marker1);
    expect(screen.getByText("Goal")).toBeInTheDocument();

    // Move pointer from marker 1 to marker 2 and click marker 2
    fireEvent.mouseLeave(marker1);
    fireEvent.mouseEnter(marker2);
    fireEvent.click(marker2);
    expect(screen.getByText("Shot on Goal")).toBeInTheDocument();
  });

  it("scales marker stroke width dynamically without vectorEffect non-scaling-stroke on micro viewBox maps", () => {
    const microSvg = `<svg viewBox="0 0 1 1" width="1" height="1"><rect width="1" height="1" fill="blue"/></svg>`;
    const microEvents: GameEventResponse[] = [
      {
        id: "micro-1",
        eventDefinitionId: goalDefId,
        isPositive: true,
        shotLocationX: 100,
        shotLocationY: 50,
        playerNumber: 7,
      },
    ];

    render(
      <MatchShotMap
        events={microEvents}
        eventDefinitionsMap={mockDefinitionsMap}
        shotMap={microSvg}
      />,
    );

    const markerBtn = screen.getByRole("button", { name: /Player #7/ });
    const circle = markerBtn.querySelector("circle");

    expect(circle).toBeInTheDocument();
    expect(circle).toHaveAttribute("stroke-width", "0.012");
    expect(circle).not.toHaveStyle({ vectorEffect: "non-scaling-stroke" });
  });

  it("renders distinct scaled hit targets and handles pointer events for overlapping edge markers on a 1x1 map", () => {
    const microSvg = `<svg viewBox="0 0 1 1" width="100" height="100"><rect width="1" height="1" fill="blue"/></svg>`;
    const microEdgeEvents: GameEventResponse[] = [
      {
        id: "micro-edge-1",
        eventDefinitionId: goalDefId,
        isPositive: true,
        shotLocationX: 100,
        shotLocationY: 50,
        playerNumber: 7,
        playerName: "Player Seven",
        eventName: "Goal",
        periodNumber: 1,
      },
      {
        id: "micro-edge-2",
        eventDefinitionId: sogDefId,
        isPositive: true,
        shotLocationX: 100,
        shotLocationY: 50,
        playerNumber: 9,
        playerName: "Player Nine",
        eventName: "Shot on Goal",
        periodNumber: 1,
      },
    ];

    render(
      <MatchShotMap
        events={microEdgeEvents}
        eventDefinitionsMap={mockDefinitionsMap}
        shotMap={microSvg}
      />,
    );

    const marker1 = screen.getByRole("button", { name: /Player #7/ });
    const marker2 = screen.getByRole("button", { name: /Player #9/ });

    // Verify markers are rendered at distinct translated center coordinates
    const parseTranslate = (el: Element) => {
      const match = el
        .getAttribute("transform")
        ?.match(/^translate\(([^,]+),\s*([^)]+)\)$/);
      expect(match).not.toBeNull();
      return { x: Number(match![1]), y: Number(match![2]) };
    };

    const pos1 = parseTranslate(marker1);
    const pos2 = parseTranslate(marker2);

    expect(pos1.x).toBeCloseTo(0.95, 5);
    expect(pos1.y).toBeCloseTo(0.5, 5);
    expect(pos2.x).toBeCloseTo(0.8825, 5);
    expect(pos2.y).toBeCloseTo(0.5, 5);

    // Verify micro-scaled circle radii prevent hit target coverage
    const circle1 = marker1.querySelector("circle");
    const circle2 = marker2.querySelector("circle");

    expect(circle1).toHaveAttribute("r", "0.045");
    expect(circle2).toHaveAttribute("r", "0.045");
    expect(circle1).toHaveAttribute("stroke-width", "0.012");
    expect(circle2).toHaveAttribute("stroke-width", "0.012");

    // Verify independent pointer event interactions
    fireEvent.mouseEnter(marker2);
    expect(screen.getByText("Shot on Goal")).toBeInTheDocument();

    fireEvent.mouseLeave(marker2);
    fireEvent.mouseEnter(marker1);
    fireEvent.click(marker1);
    expect(screen.getByText("Goal")).toBeInTheDocument();

    fireEvent.mouseLeave(marker1);
    fireEvent.mouseEnter(marker2);
    fireEvent.click(marker2);
    expect(screen.getByText("Shot on Goal")).toBeInTheDocument();
  });

  it("renders markers for uncached event definitions when valid shot coordinates are present", () => {
    const uncachedEvents: GameEventResponse[] = [
      {
        id: "uncached-event-1",
        eventDefinitionId: "def-unknown-id",
        isPositive: true,
        shotLocationX: 50,
        shotLocationY: 50,
        playerNumber: 88,
      },
    ];

    render(
      <MatchShotMap
        events={uncachedEvents}
        eventDefinitionsMap={new Map()}
        shotMap={defaultSvgLayout}
      />,
    );

    expect(screen.getByText("88")).toBeInTheDocument();
  });

  it("scales shot label font size and baseline offset proportionally with map dimensions", () => {
    const microSvg = `<svg viewBox="0 0 1 1" width="1" height="1"><rect width="1" height="1" fill="blue"/></svg>`;
    const microEvents: GameEventResponse[] = [
      {
        id: "micro-label-1",
        eventDefinitionId: goalDefId,
        isPositive: true,
        shotLocationX: 50,
        shotLocationY: 50,
        playerNumber: 7,
      },
    ];

    render(
      <MatchShotMap
        events={microEvents}
        eventDefinitionsMap={mockDefinitionsMap}
        shotMap={microSvg}
      />,
    );

    const labelText = screen.getByText("7");
    expect(labelText).toHaveAttribute("font-size", "0.052");
    expect(labelText).toHaveAttribute("y", "0.018");
  });

  it("calculates vertical positioning for tooltips near top and bottom edges to keep player details visible", () => {
    const edgeEvents: GameEventResponse[] = [
      {
        id: "top-edge",
        eventDefinitionId: goalDefId,
        isPositive: true,
        shotLocationX: 50,
        shotLocationY: 98, // locY = 2
        playerNumber: 7,
        playerName: "Top Forward",
        eventName: "Goal",
      },
      {
        id: "bottom-edge",
        eventDefinitionId: goalDefId,
        isPositive: true,
        shotLocationX: 50,
        shotLocationY: 2, // locY = 98
        playerNumber: 10,
        playerName: "Bottom Driver",
        eventName: "Goal",
      },
    ];

    const { rerender } = render(
      <MatchShotMap
        events={edgeEvents}
        eventDefinitionsMap={mockDefinitionsMap}
        shotMap={defaultSvgLayout}
      />,
    );

    // Click top-edge marker (locY = 2)
    const topMarker = screen.getByText("7");
    fireEvent.click(topMarker);

    const topTooltip = screen.getByText(/Top Forward/).closest("div.absolute");
    expect(topTooltip).toBeInTheDocument();
    expect(topTooltip).toHaveStyle({ top: "6%" });
    expect(topTooltip).toHaveClass("mt-0");

    // Re-render and click bottom-edge marker (locY = 98)
    rerender(
      <MatchShotMap
        events={edgeEvents}
        eventDefinitionsMap={mockDefinitionsMap}
        shotMap={defaultSvgLayout}
      />,
    );

    const bottomMarker = screen.getByText("10");
    fireEvent.click(bottomMarker);

    const bottomTooltip = screen
      .getByText(/Bottom Driver/)
      .closest("div.absolute");
    expect(bottomTooltip).toBeInTheDocument();
    expect(bottomTooltip).toHaveStyle({ top: "94%" });
    expect(bottomTooltip).toHaveClass("-translate-y-full");
  });

  it("calculates vertical positioning for tooltips near the midpoint correctly", () => {
    const midEvents: GameEventResponse[] = [
      {
        id: "mid-event",
        eventDefinitionId: goalDefId,
        isPositive: true,
        shotLocationX: 50,
        shotLocationY: 50, // locY = 50
        playerNumber: 9,
        playerName: "Midfielder",
        eventName: "Goal",
      },
    ];

    render(
      <MatchShotMap
        events={midEvents}
        eventDefinitionsMap={mockDefinitionsMap}
        shotMap={defaultSvgLayout}
      />,
    );

    const marker = screen.getByText("9");
    fireEvent.click(marker);

    const tooltip = screen.getByText(/Midfielder/).closest("div.absolute");
    expect(tooltip).toBeInTheDocument();
    expect(tooltip).toHaveStyle({ top: "46%" });
    expect(tooltip).toHaveClass("-translate-y-full");
  });

  it("renders full tooltip visibly when shotMap has a short aspect ratio with a midpoint marker inside a report modal container", () => {
    const shortSvgLayout = `<svg viewBox="0 0 615 100" width="615" height="100"><rect width="615" height="100" fill="blue"/></svg>`;
    const midEvent: GameEventResponse[] = [
      {
        id: "short-mid-event",
        eventDefinitionId: goalDefId,
        isPositive: true,
        shotLocationX: 50,
        shotLocationY: 50, // locY = 50 -> topPercent = 46%
        playerNumber: 99,
        playerName: "Short Map Player",
        eventName: "Goal",
        periodNumber: 2,
        normalizedMatchTime: "04:30.000",
      },
    ];

    const { container } = render(
      <div className="relative overflow-visible max-h-400px">
        <MatchShotMap
          events={midEvent}
          eventDefinitionsMap={mockDefinitionsMap}
          shotMap={shortSvgLayout}
        />
      </div>,
    );

    const marker = screen.getByText("99");
    fireEvent.click(marker);

    const tooltip = screen
      .getByText(/Short Map Player/)
      .closest("div.absolute");
    expect(tooltip).toBeInTheDocument();
    expect(tooltip).toHaveClass("opacity-100");
    expect(tooltip).not.toHaveClass("invisible");
    expect(tooltip).not.toHaveClass("opacity-0");

    const mapWrapper = container.querySelector(".relative.w-full");
    expect(mapWrapper).not.toHaveClass("overflow-hidden");
  });

  it("scales marker dimensions and focused stroke width proportionally for large viewBox maps", () => {
    const largeSvg = `<svg viewBox="0 0 6150 2480" width="6150" height="2480"><rect width="6150" height="2480" fill="blue"/></svg>`;
    const largeEvents: GameEventResponse[] = [
      {
        id: "large-1",
        eventDefinitionId: goalDefId,
        isPositive: true,
        shotLocationX: 50,
        shotLocationY: 50,
        playerNumber: 7,
      },
    ];

    render(
      <MatchShotMap
        events={largeEvents}
        eventDefinitionsMap={mockDefinitionsMap}
        shotMap={largeSvg}
      />,
    );

    const markerBtn = screen.getByRole("button", { name: /Player #7/ });
    const circle = markerBtn.querySelector("circle");

    expect(circle).toHaveAttribute("r", "111.6");
    expect(circle).toHaveAttribute("stroke-width", "29.76");
    expect(circle).toHaveStyle({ "--focus-stroke-width": "44.64" });
  });

  it("cycles selection continuously in a 2-marker cluster when starting from the last marker", () => {
    const smallSvg = `<svg viewBox="0 0 615 248" width="615" height="248"><rect width="615" height="248" fill="blue"/></svg>`;
    const twoClusterEvents: GameEventResponse[] = [
      {
        id: "cluster-1",
        eventDefinitionId: goalDefId,
        isPositive: true,
        shotLocationX: 50,
        shotLocationY: 50,
        playerNumber: 1,
        playerName: "Player One",
        eventName: "Goal",
      },
      {
        id: "cluster-2",
        eventDefinitionId: sogDefId,
        isPositive: true,
        shotLocationX: 50,
        shotLocationY: 50,
        playerNumber: 2,
        playerName: "Player Two",
        eventName: "Shot on Goal",
      },
    ];

    render(
      <MatchShotMap
        events={twoClusterEvents}
        eventDefinitionsMap={mockDefinitionsMap}
        shotMap={smallSvg}
      />,
    );

    const marker2 = screen.getByRole("button", { name: /Player #2/ });

    // Click marker 2 (last marker in cluster)
    fireEvent.click(marker2);
    expect(screen.getByText(/Player Two/)).toBeInTheDocument();

    // Click marker 2 again -> cycles to marker 1
    fireEvent.click(marker2);
    expect(screen.getByText(/Player One/)).toBeInTheDocument();

    // Click marker 2 again -> cycles back to marker 2
    fireEvent.click(marker2);
    expect(screen.getByText(/Player Two/)).toBeInTheDocument();
  });

  describe("clips of the shots", () => {
    const AUTO_DISMISS_MS = 3500;
    const HOVER_DELAY_MS = 150;
    const TIMED_SHOT = { ...mockEvents[0], videoTimeSec: 95.5 };
    const UNTIMED_SHOT = { ...mockEvents[1], videoTimeSec: null };
    const clipEvents = [TIMED_SHOT, UNTIMED_SHOT];
    const onPlayVideo = vi.fn<PlayVideoHandler>();

    const renderShots = (isVideoOpen = false, handler = true) => {
      const createMap = (isOpen: boolean) => (
        <>
          <MatchShotMap
            events={clipEvents}
            eventDefinitionsMap={mockDefinitionsMap}
            shotMap={defaultSvgLayout}
            onPlayVideo={handler ? onPlayVideo : undefined}
            isVideoOpen={isOpen}
          />
          <button type="button">Outside</button>
        </>
      );
      const { rerender } = render(createMap(isVideoOpen));
      return (isOpen: boolean) => rerender(createMap(isOpen));
    };

    const getMarker = (name: RegExp) => screen.getByRole("button", { name });
    const getTimedMarker = () => getMarker(/Player #7/);
    const getUntimedMarker = () => getMarker(/Player #10/);
    const getWatchButton = () =>
      screen.getByRole("button", { name: "Watch Clip" });
    const getTooltip = (text: RegExp) => {
      const tooltip = screen.getByText(text).closest("div.absolute");
      if (!tooltip) throw new Error("The text is in no tooltip.");
      return tooltip;
    };
    const getTimedTooltip = () => getTooltip(/Forward/);
    const passTime = (milliseconds: number) =>
      act(() => {
        vi.advanceTimersByTime(milliseconds);
      });
    const focus = (element: Element) =>
      act(() => (element as HTMLElement).focus());

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("are offered in the tooltip of a shot with a video time", () => {
      renderShots();
      fireEvent.click(getTimedMarker());

      expect(getTimedTooltip()).toHaveClass("pointer-events-auto");
      fireEvent.click(getWatchButton());

      expect(onPlayVideo).toHaveBeenCalledExactlyOnceWith({
        eventName: "Goal",
        isPositive: true,
        playerLabel: "#7 Forward",
        periodNumber: 1,
        matchTime: "02:15",
        videoTimeSec: 95.5,
      });
      expect(getWatchButton()).toHaveFocus();
    });

    it("are not offered for a shot without a video time, whose tooltip works as before", () => {
      renderShots();
      fireEvent.mouseEnter(getUntimedMarker());

      const tooltip = getTooltip(/Driver/);
      expect(screen.queryByText("Watch Clip")).not.toBeInTheDocument();
      expect(tooltip).toHaveClass("pointer-events-none", "opacity-100");
      fireEvent.mouseLeave(getUntimedMarker());
      expect(tooltip).toHaveClass("invisible");
    });

    it("are not offered without a video, and the tooltip dismisses itself as before", () => {
      renderShots(false, false);
      focus(getTimedMarker());
      fireEvent.keyDown(getTimedMarker(), { key: "Enter" });

      const tooltip = getTimedTooltip();
      expect(screen.queryByText("Watch Clip")).not.toBeInTheDocument();
      expect(tooltip).toHaveClass("pointer-events-none", "opacity-100");
      expect(fireEvent.keyDown(getTimedMarker(), { key: "Tab" })).toBe(true);
      expect(fireEvent.keyDown(getTimedMarker(), { key: "Escape" })).toBe(true);
      passTime(AUTO_DISMISS_MS);
      expect(tooltip).toHaveClass("invisible");
    });

    it("can be reached with the pointer", () => {
      renderShots();
      fireEvent.mouseEnter(getTimedMarker());
      const tooltip = getTimedTooltip();

      fireEvent.mouseLeave(getTimedMarker());
      passTime(HOVER_DELAY_MS - 1);
      fireEvent.mouseEnter(tooltip);
      passTime(AUTO_DISMISS_MS);
      expect(tooltip).not.toHaveClass("invisible");

      fireEvent.mouseLeave(tooltip);
      passTime(HOVER_DELAY_MS);
      expect(tooltip).toHaveClass("invisible", "pointer-events-none");
    });

    it("keep a selected shot open while the pointer or the focus is in its tooltip", () => {
      renderShots();
      fireEvent.click(getTimedMarker());
      const tooltip = getTimedTooltip();

      fireEvent.mouseEnter(tooltip);
      passTime(2 * AUTO_DISMISS_MS);
      focus(getWatchButton());
      fireEvent.mouseLeave(tooltip);
      passTime(2 * AUTO_DISMISS_MS);
      expect(tooltip).not.toHaveClass("invisible");

      focus(screen.getByRole("button", { name: "Outside" }));
      passTime(AUTO_DISMISS_MS - 1);
      expect(tooltip).not.toHaveClass("invisible");
      passTime(1);
      expect(tooltip).toHaveClass("invisible");
    });

    it("can be reached with Tab and left with Shift+Tab", () => {
      renderShots();
      focus(getTimedMarker());
      fireEvent.keyDown(getTimedMarker(), { key: "Enter" });
      passTime(2 * AUTO_DISMISS_MS);

      expect(fireEvent.keyDown(getTimedMarker(), { key: "Tab" })).toBe(false);
      expect(getWatchButton()).toHaveFocus();
      expect(
        fireEvent.keyDown(getWatchButton(), { key: "Tab", shiftKey: true }),
      ).toBe(false);
      expect(getTimedMarker()).toHaveFocus();
      // The other marker is not active, so the browser moves the focus.
      expect(fireEvent.keyDown(getUntimedMarker(), { key: "Tab" })).toBe(true);
    });

    it("close with Escape, which returns the focus to the marker", () => {
      renderShots();
      focus(getTimedMarker());
      fireEvent.keyDown(getTimedMarker(), { key: "Enter" });
      fireEvent.keyDown(getTimedMarker(), { key: "Tab" });

      expect(fireEvent.keyDown(getWatchButton(), { key: "Escape" })).toBe(
        false,
      );

      expect(getTimedTooltip()).toHaveClass("invisible");
      expect(getTimedMarker()).toHaveFocus();
    });

    it("close with a click beside the marker and the tooltip", () => {
      renderShots();
      fireEvent.click(getTimedMarker());
      const tooltip = getTimedTooltip();

      fireEvent.click(screen.getByText("Q1 02:15"));
      expect(tooltip).not.toHaveClass("invisible");
      fireEvent.click(screen.getByLabelText("Match Shot Map"));

      expect(tooltip).toHaveClass("invisible");
    });

    it("keep the tooltip of a selected shot until they are closed", () => {
      const setVideoOpen = renderShots();
      fireEvent.click(getTimedMarker());
      const tooltip = getTimedTooltip();

      setVideoOpen(true);
      passTime(3 * AUTO_DISMISS_MS);
      expect(tooltip).not.toHaveClass("invisible");

      setVideoOpen(false);
      passTime(AUTO_DISMISS_MS - 1);
      expect(tooltip).not.toHaveClass("invisible");
      passTime(1);
      expect(tooltip).toHaveClass("invisible");
    });

    it("keep the tooltip of a shot under the pointer until the focus has returned and left", () => {
      const setVideoOpen = renderShots();
      fireEvent.mouseEnter(getTimedMarker());
      const tooltip = getTimedTooltip();
      fireEvent.mouseEnter(tooltip);
      focus(getWatchButton());

      // The clip covers the pointer and takes the focus.
      setVideoOpen(true);
      fireEvent.mouseLeave(tooltip);
      focus(screen.getByRole("button", { name: "Outside" }));
      passTime(3 * AUTO_DISMISS_MS);
      expect(tooltip).not.toHaveClass("invisible");

      focus(getWatchButton());
      setVideoOpen(false);
      passTime(AUTO_DISMISS_MS);
      expect(tooltip).not.toHaveClass("invisible");
      focus(screen.getByRole("button", { name: "Outside" }));
      expect(tooltip).toHaveClass("invisible");
    });

    it("leave no tooltip behind when the focus does not return", () => {
      const setVideoOpen = renderShots();
      fireEvent.mouseEnter(getTimedMarker());
      const tooltip = getTimedTooltip();
      setVideoOpen(true);

      setVideoOpen(false);

      expect(tooltip).toHaveClass("invisible");
    });
  });
});

import { renderHook, act } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useTTAConsole } from "../hooks/useTTAConsole";
import matchReducer from "../store/matchSlice";
import presenceReducer from "../../playerpresences/store/presenceSlice";
import uiReducer from "../../../store/slices/uiSlice";
import navigationReducer from "../../../store/slices/navigationSlice";
import type { RootState } from "../../../store";

const mockRecordGameEvent = vi.fn();
const mockUseMatchLifecycle = vi.fn().mockReturnValue({
  periodNumber: 1,
  isPeriodActive: true,
  isInsideStoppage: false,
});

vi.mock("../hooks/useMatchLifecycle", () => ({
  useMatchLifecycle: () => mockUseMatchLifecycle(),
}));

vi.mock("../hooks/useGameEvents", () => ({
  useGameEvents: () => ({
    recordGameEvent: mockRecordGameEvent,
  }),
}));

type TestState = {
  match?: Partial<RootState["match"]>;
  presence?: Partial<RootState["presence"]>;
  ui?: Partial<RootState["ui"]>;
  navigation?: Partial<RootState["navigation"]>;
};

const createTestStore = (preloadedState?: TestState) => {
  return configureStore({
    reducer: {
      match: matchReducer,
      presence: presenceReducer,
      ui: uiReducer,
      navigation: navigationReducer,
    },
    preloadedState: preloadedState as unknown as RootState,
  });
};

const createWrapper = (store: ReturnType<typeof createTestStore>) => {
  return function TestWrapper({ children }: { children: React.ReactNode }) {
    return <Provider store={store}>{children}</Provider>;
  };
};

describe("useTTAConsole Custom Hook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRecordGameEvent.mockResolvedValue(undefined);
    mockUseMatchLifecycle.mockReturnValue({
      periodNumber: 1,
      isPeriodActive: true,
      isInsideStoppage: false,
    });
  });

  it("should initialize console state based on active match and lifecycle", () => {
    const store = createTestStore({
      match: { activeMatchId: "m-123" },
    });

    const { result } = renderHook(() => useTTAConsole(), {
      wrapper: createWrapper(store),
    });

    expect(result.current.activeMatchId).toBe("m-123");
    expect(result.current.periodNumber).toBe(1);
    expect(result.current.isRecordingEnabled).toBe(true);
    expect(result.current.pendingAction).toBeNull();
    expect(result.current.pendingLocation).toBeNull();
    expect(result.current.pendingShotLocation).toBeNull();
    expect(result.current.selectedPlayerId).toBeNull();
  });

  it.each([
    { isPeriodActive: true, isInsideStoppage: false, expected: true },
    { isPeriodActive: true, isInsideStoppage: true, expected: true },
    { isPeriodActive: false, isInsideStoppage: false, expected: false },
    { isPeriodActive: false, isInsideStoppage: true, expected: false },
  ])(
    "should set isRecordingEnabled=$expected when isPeriodActive=$isPeriodActive and isInsideStoppage=$isInsideStoppage",
    ({ isPeriodActive, isInsideStoppage, expected }) => {
      mockUseMatchLifecycle.mockReturnValue({
        periodNumber: 1,
        isPeriodActive,
        isInsideStoppage,
      });

      const store = createTestStore({
        match: { activeMatchId: "m-123" },
      });

      const { result } = renderHook(() => useTTAConsole(), {
        wrapper: createWrapper(store),
      });

      expect(result.current.isRecordingEnabled).toBe(expected);
    },
  );

  describe("clock stoppage", () => {
    const STOPPAGE_STARTED_AT = "2026-09-03T10:05:00.000Z";
    const mockStartTime = vi.fn<() => Promise<void>>();

    const mockStoppedLifecycle = (overrides: Record<string, unknown> = {}) => {
      mockUseMatchLifecycle.mockReturnValue({
        periodNumber: 1,
        isPeriodActive: true,
        isInsideStoppage: true,
        stoppageStartedAt: STOPPAGE_STARTED_AT,
        startTime: mockStartTime,
        ...overrides,
      });
    };

    const renderConsole = () => {
      const store = createTestStore({
        match: { activeMatchId: "m-123" },
      });
      return renderHook(() => useTTAConsole(), {
        wrapper: createWrapper(store),
      });
    };

    beforeEach(() => {
      mockStartTime.mockReset();
      mockStartTime.mockResolvedValue(undefined);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("should expose isClockStopped and stoppageStartedAt while the clock is stopped", () => {
      mockStoppedLifecycle();

      const { result } = renderConsole();

      expect(result.current.isClockStopped).toBe(true);
      expect(result.current.stoppageStartedAt).toBe(STOPPAGE_STARTED_AT);
      expect(result.current.isResumingClock).toBe(false);
    });

    it("should not report a stopped clock when the period is inactive", () => {
      mockStoppedLifecycle({ isPeriodActive: false });

      const { result } = renderConsole();

      expect(result.current.isClockStopped).toBe(false);
      expect(result.current.isRecordingEnabled).toBe(false);
    });

    it("should default stoppageStartedAt to null when the lifecycle omits it", () => {
      const { result } = renderConsole();

      expect(result.current.isClockStopped).toBe(false);
      expect(result.current.stoppageStartedAt).toBeNull();
    });

    it("should record a game event while the clock is stopped", async () => {
      mockStoppedLifecycle();

      const { result } = renderConsole();

      act(() => {
        result.current.handleActionSelect("Goal", true, "def-goal-1", true);
        result.current.setSelectedPlayerId("player-7");
      });

      await act(async () => {
        await result.current.handleEnter();
      });

      expect(mockRecordGameEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          selectedPlayerId: "player-7",
          actionName: "Goal",
          eventDefinitionId: "def-goal-1",
        }),
      );
      expect(result.current.consoleError).toBeNull();
      expect(result.current.pendingAction).toBeNull();
    });

    it("should resume the clock through startTime", async () => {
      mockStoppedLifecycle();

      const { result } = renderConsole();

      await act(async () => {
        await result.current.handleResumeClock();
      });

      expect(mockStartTime).toHaveBeenCalledTimes(1);
      expect(result.current.isResumingClock).toBe(false);
      expect(result.current.consoleError).toBeNull();
    });

    it("should ignore repeated resume requests while one is in flight", async () => {
      let resolveStartTime: () => void = () => {};
      mockStartTime.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            resolveStartTime = resolve;
          }),
      );
      mockStoppedLifecycle();

      const { result } = renderConsole();

      let firstResume: Promise<void> = Promise.resolve();
      act(() => {
        firstResume = result.current.handleResumeClock();
        void result.current.handleResumeClock();
      });

      expect(result.current.isResumingClock).toBe(true);

      await act(async () => {
        await result.current.handleResumeClock();
      });

      expect(mockStartTime).toHaveBeenCalledTimes(1);

      await act(async () => {
        resolveStartTime();
        await firstResume;
      });

      expect(result.current.isResumingClock).toBe(false);
    });

    it("should surface resume failures in consoleError", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockStartTime.mockRejectedValueOnce(new Error("Clock write failed"));
      mockStoppedLifecycle();

      const { result } = renderConsole();

      await act(async () => {
        await result.current.handleResumeClock();
      });

      expect(result.current.consoleError).toBe("Clock write failed");
      expect(result.current.isResumingClock).toBe(false);
    });

    it("should use a fallback message for non-Error resume failures", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockStartTime.mockRejectedValueOnce("unknown failure");
      mockStoppedLifecycle();

      const { result } = renderConsole();

      await act(async () => {
        await result.current.handleResumeClock();
      });

      expect(result.current.consoleError).toBe(
        "Failed to resume the game clock.",
      );
    });

    it("should ignore resume requests while an event is being submitted", async () => {
      let resolveRecord: () => void = () => {};
      mockRecordGameEvent.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveRecord = resolve;
          }),
      );
      mockStoppedLifecycle();

      const { result } = renderConsole();

      act(() => {
        result.current.handleActionSelect("Goal", true, "def-goal-1", true);
        result.current.setSelectedPlayerId("player-7");
      });

      let enterPromise: Promise<void> = Promise.resolve();
      act(() => {
        enterPromise = result.current.handleEnter();
      });

      expect(result.current.isSubmitting).toBe(true);

      await act(async () => {
        await result.current.handleResumeClock();
      });

      expect(mockStartTime).not.toHaveBeenCalled();

      await act(async () => {
        resolveRecord();
        await enterPromise;
      });
    });

    it("should do nothing when the lifecycle does not provide startTime", async () => {
      mockStoppedLifecycle({ startTime: undefined });

      const { result } = renderConsole();

      await act(async () => {
        await result.current.handleResumeClock();
      });

      expect(result.current.isResumingClock).toBe(false);
      expect(result.current.consoleError).toBeNull();
    });
  });

  it("should update action selection when handleActionSelect is called", () => {
    const store = createTestStore({
      match: { activeMatchId: "m-123" },
    });

    const { result } = renderHook(() => useTTAConsole(), {
      wrapper: createWrapper(store),
    });

    act(() => {
      result.current.handleActionSelect("Shot", true, "def-shot-1", true);
    });

    expect(result.current.pendingAction).toEqual({
      name: "Shot",
      isPositive: true,
      eventDefinitionId: "def-shot-1",
    });
  });

  it("should clear pendingShotLocation when a non-shot action is selected", () => {
    const store = createTestStore({
      match: { activeMatchId: "m-123" },
    });

    const { result } = renderHook(() => useTTAConsole(), {
      wrapper: createWrapper(store),
    });

    act(() => {
      result.current.handleActionSelect("Goal", true, "def-goal-1", true);
      result.current.handleShotLocationSelect(30.0, 40.0);
    });

    expect(result.current.pendingShotLocation).toEqual({
      shotLocationX: 30.0,
      shotLocationY: 40.0,
    });

    act(() => {
      result.current.handleActionSelect("Pass", true, "def-pass-1", false);
    });

    expect(result.current.pendingShotLocation).toBeNull();
  });

  it("should ignore action selection if eventDefinitionId is missing", () => {
    const store = createTestStore({
      match: { activeMatchId: "m-123" },
    });

    const { result } = renderHook(() => useTTAConsole(), {
      wrapper: createWrapper(store),
    });

    act(() => {
      result.current.handleActionSelect("Shot", true, undefined);
    });

    expect(result.current.pendingAction).toBeNull();
  });

  it("should update location state when handleLocationSelect is called", () => {
    const store = createTestStore({
      match: { activeMatchId: "m-123" },
    });

    const { result } = renderHook(() => useTTAConsole(), {
      wrapper: createWrapper(store),
    });

    act(() => {
      result.current.handleLocationSelect(25.5, 75.0);
    });

    expect(result.current.pendingLocation).toEqual({
      locationX: 25.5,
      locationY: 75.0,
    });

    act(() => {
      result.current.handleLocationSelect(null, null);
    });

    expect(result.current.pendingLocation).toBeNull();
  });

  it("should update goal shot location state when handleShotLocationSelect is called", () => {
    const store = createTestStore({
      match: { activeMatchId: "m-123" },
    });

    const { result } = renderHook(() => useTTAConsole(), {
      wrapper: createWrapper(store),
    });

    act(() => {
      result.current.handleShotLocationSelect(35.0, 85.0);
    });

    expect(result.current.pendingShotLocation).toEqual({
      shotLocationX: 35.0,
      shotLocationY: 85.0,
    });

    act(() => {
      result.current.handleShotLocationSelect(null, null);
    });

    expect(result.current.pendingShotLocation).toBeNull();
  });

  it("should clear pendingAction, pendingLocation, pendingShotLocation, and consoleError when clearPendingAction is called", async () => {
    mockRecordGameEvent.mockRejectedValueOnce(
      new Error("Database write error"),
    );

    const store = createTestStore({
      match: { activeMatchId: "m-123" },
    });

    const { result } = renderHook(() => useTTAConsole(), {
      wrapper: createWrapper(store),
    });

    act(() => {
      result.current.handleActionSelect("Shot", true, "def-shot-1", true);
      result.current.handleLocationSelect(10.0, 20.0);
      result.current.handleShotLocationSelect(30.0, 40.0);
      result.current.setSelectedPlayerId("player-7");
    });

    expect(result.current.pendingAction).not.toBeNull();
    expect(result.current.pendingShotLocation).not.toBeNull();

    await act(async () => {
      await result.current.handleEnter();
    });

    expect(result.current.consoleError).toBe("Database write error");

    act(() => {
      result.current.clearPendingAction();
    });

    expect(result.current.pendingAction).toBeNull();
    expect(result.current.pendingLocation).toBeNull();
    expect(result.current.pendingShotLocation).toBeNull();
    expect(result.current.consoleError).toBeNull();
  });

  it("should record game event and reset all selections on handleEnter", async () => {
    const store = createTestStore({
      match: { activeMatchId: "m-123" },
    });

    const { result } = renderHook(() => useTTAConsole(), {
      wrapper: createWrapper(store),
    });

    act(() => {
      result.current.handleActionSelect("Goal", true, "def-goal-1", true);
      result.current.setSelectedPlayerId("player-7");
    });

    await act(async () => {
      await result.current.handleEnter();
    });

    expect(mockRecordGameEvent).toHaveBeenCalledWith({
      selectedPlayerId: "player-7",
      actionName: "Goal",
      isPositive: true,
      eventDefinitionId: "def-goal-1",
      isLeadToGoal: false,
      locationX: null,
      locationY: null,
      shotLocationX: null,
      shotLocationY: null,
    });

    expect(result.current.pendingAction).toBeNull();
    expect(result.current.pendingLocation).toBeNull();
    expect(result.current.pendingShotLocation).toBeNull();
    expect(result.current.selectedPlayerId).toBeNull();
  });

  it("should record game event with spatial coordinates and shot target location on handleEnter", async () => {
    const store = createTestStore({
      match: { activeMatchId: "m-123" },
    });

    const { result } = renderHook(() => useTTAConsole(), {
      wrapper: createWrapper(store),
    });

    act(() => {
      result.current.handleActionSelect("Goal", true, "def-goal-1", true);
      result.current.handleLocationSelect(50.0, 50.0);
      result.current.handleShotLocationSelect(25.0, 75.0);
      result.current.setSelectedPlayerId("player-7");
    });

    await act(async () => {
      await result.current.handleEnter();
    });

    expect(mockRecordGameEvent).toHaveBeenCalledWith({
      selectedPlayerId: "player-7",
      actionName: "Goal",
      isPositive: true,
      eventDefinitionId: "def-goal-1",
      isLeadToGoal: false,
      locationX: 50.0,
      locationY: 50.0,
      shotLocationX: 25.0,
      shotLocationY: 75.0,
    });

    expect(result.current.pendingAction).toBeNull();
    expect(result.current.pendingLocation).toBeNull();
    expect(result.current.pendingShotLocation).toBeNull();
    expect(result.current.selectedPlayerId).toBeNull();
  });

  it("should catch errors during handleEnter and set consoleError state", async () => {
    mockRecordGameEvent.mockRejectedValueOnce(
      new Error("Database write error"),
    );

    const store = createTestStore({
      match: { activeMatchId: "m-123" },
    });

    const { result } = renderHook(() => useTTAConsole(), {
      wrapper: createWrapper(store),
    });

    act(() => {
      result.current.handleActionSelect("Foul", false, "def-foul-1", false);
      result.current.setSelectedPlayerId("player-4");
    });

    await act(async () => {
      await result.current.handleEnter();
    });

    expect(result.current.consoleError).toBe("Database write error");
  });

  it("should reset selection state when periodNumber changes", () => {
    const store = createTestStore({
      match: { activeMatchId: "m-123" },
    });

    const { result, rerender } = renderHook(() => useTTAConsole(), {
      wrapper: createWrapper(store),
    });

    act(() => {
      result.current.handleActionSelect("Goal", true, "def-goal-1", true);
      result.current.handleLocationSelect(30.0, 40.0);
      result.current.handleShotLocationSelect(15.0, 85.0);
      result.current.setSelectedPlayerId("player-7");
    });

    expect(result.current.pendingAction).not.toBeNull();
    expect(result.current.pendingShotLocation).not.toBeNull();

    mockUseMatchLifecycle.mockReturnValue({
      periodNumber: 2,
      isPeriodActive: true,
      isInsideStoppage: false,
    });

    rerender();

    expect(result.current.periodNumber).toBe(2);
    expect(result.current.pendingAction).toBeNull();
    expect(result.current.pendingLocation).toBeNull();
    expect(result.current.pendingShotLocation).toBeNull();
    expect(result.current.selectedPlayerId).toBeNull();
  });

  it("should reset match and presence state in Redux on handleFinalizeSuccess", () => {
    const onCompleteMatch = vi.fn();
    const store = createTestStore({
      match: { activeMatchId: "m-123" },
    });

    const { result } = renderHook(() => useTTAConsole({ onCompleteMatch }), {
      wrapper: createWrapper(store),
    });

    act(() => {
      result.current.handleFinalizeSuccess();
    });

    expect(store.getState().match.activeMatchId).toBeNull();
    expect(onCompleteMatch).toHaveBeenCalled();
  });

  it("should preserve pendingShotLocation when re-selecting a shot action with isShot=true", () => {
    const store = createTestStore({
      match: { activeMatchId: "m-123" },
    });

    const { result } = renderHook(() => useTTAConsole(), {
      wrapper: createWrapper(store),
    });

    // Select shot action and set shot target coordinates
    act(() => {
      result.current.handleActionSelect("Shot", true, "def-shot-1", true);
      result.current.handleShotLocationSelect(40.0, 80.0);
    });

    expect(result.current.pendingShotLocation).toEqual({
      shotLocationX: 40.0,
      shotLocationY: 80.0,
    });

    // Re-select the shot action (e.g. from TTAPanel) with isShot=true
    act(() => {
      result.current.handleActionSelect("Shot", true, "def-shot-1", true);
    });

    // Pending shot target location must be preserved intact
    expect(result.current.pendingShotLocation).toEqual({
      shotLocationX: 40.0,
      shotLocationY: 80.0,
    });
  });

  it("should prevent updating shot location when isSubmitting is true", async () => {
    let resolveRecord: (value: unknown) => void;
    const pendingRecordPromise = new Promise((resolve) => {
      resolveRecord = resolve;
    });

    mockRecordGameEvent.mockReturnValueOnce(pendingRecordPromise);

    const store = createTestStore({
      match: { activeMatchId: "m-123" },
    });

    const { result } = renderHook(() => useTTAConsole(), {
      wrapper: createWrapper(store),
    });

    act(() => {
      result.current.handleActionSelect("Shot", true, "def-shot-1", true);
      result.current.handleShotLocationSelect(10.0, 20.0);
      result.current.setSelectedPlayerId("player-1");
    });

    let enterPromise: Promise<void>;
    act(() => {
      enterPromise = result.current.handleEnter();
    });

    expect(result.current.isSubmitting).toBe(true);

    // Attempt to change shot location while submission is in progress
    act(() => {
      result.current.handleShotLocationSelect(50.0, 60.0);
    });

    // Target coordinates must remain unchanged (10.0, 20.0) while submitting
    expect(result.current.pendingShotLocation).toEqual({
      shotLocationX: 10.0,
      shotLocationY: 20.0,
    });

    await act(async () => {
      resolveRecord!(undefined);
      await enterPromise;
    });

    expect(result.current.isSubmitting).toBe(false);
  });

  it("should prevent updating spatial field location when isSubmitting is true", async () => {
    let resolveRecord: (value: unknown) => void;
    const pendingRecordPromise = new Promise((resolve) => {
      resolveRecord = resolve;
    });

    mockRecordGameEvent.mockReturnValueOnce(pendingRecordPromise);

    const store = createTestStore({
      match: { activeMatchId: "m-123" },
    });

    const { result } = renderHook(() => useTTAConsole(), {
      wrapper: createWrapper(store),
    });

    act(() => {
      result.current.handleActionSelect("Pass", true, "def-pass-1", false);
      result.current.handleLocationSelect(20.0, 30.0);
      result.current.setSelectedPlayerId("player-1");
    });

    let enterPromise: Promise<void>;
    act(() => {
      enterPromise = result.current.handleEnter();
    });

    expect(result.current.isSubmitting).toBe(true);

    // Attempt to change spatial location while submission is in progress
    act(() => {
      result.current.handleLocationSelect(70.0, 80.0);
    });

    // Location coordinates must remain unchanged (20.0, 30.0) while submitting
    expect(result.current.pendingLocation).toEqual({
      locationX: 20.0,
      locationY: 30.0,
    });

    await act(async () => {
      resolveRecord!(undefined);
      await enterPromise;
    });

    expect(result.current.isSubmitting).toBe(false);
  });

  it("should automatically clear selectedPlayerId when that player leaves activeLineupIds", () => {
    const store = createTestStore({
      match: { activeMatchId: "m-123" },
      presence: { activeLineupIds: ["player-1", "player-2"] },
    });

    const { result, rerender } = renderHook(() => useTTAConsole(), {
      wrapper: createWrapper(store),
    });

    act(() => {
      result.current.setSelectedPlayerId("player-2");
    });
    expect(result.current.selectedPlayerId).toBe("player-2");

    act(() => {
      store.dispatch({
        type: "presence/syncActiveAndBenchRoster",
        payload: { active: ["player-1"], bench: ["player-2"] },
      });
    });
    rerender();

    expect(result.current.selectedPlayerId).toBeNull();
  });

  it("should clear stale selectedPlayerId and skip recordGameEvent in handleEnter if player exited activeLineupIds", async () => {
    const store = createTestStore({
      match: { activeMatchId: "m-123" },
      presence: { activeLineupIds: ["player-1", "player-2"] },
    });

    const { result } = renderHook(() => useTTAConsole(), {
      wrapper: createWrapper(store),
    });

    act(() => {
      result.current.handleActionSelect("Goal", true, "def-goal-1", true);
      result.current.setSelectedPlayerId("player-2");
    });

    const staleHandleEnter = result.current.handleEnter;

    act(() => {
      store.dispatch({
        type: "presence/syncActiveAndBenchRoster",
        payload: { active: ["player-1"], bench: ["player-2"] },
      });
    });

    await act(async () => {
      await staleHandleEnter();
    });

    expect(mockRecordGameEvent).not.toHaveBeenCalled();
    expect(result.current.selectedPlayerId).toBeNull();
  });

  it("should clear selectedPlayerId on render and in captured handleEnter when the last active player moves to the bench", async () => {
    const store = createTestStore({
      match: { activeMatchId: "m-123" },
      presence: { activeLineupIds: ["player-1"], benchLineupIds: [] },
    });

    const { result, rerender } = renderHook(() => useTTAConsole(), {
      wrapper: createWrapper(store),
    });

    act(() => {
      result.current.handleActionSelect("Goal", true, "def-goal-1", true);
      result.current.setSelectedPlayerId("player-1");
    });

    expect(result.current.selectedPlayerId).toBe("player-1");

    const capturedHandleEnter = result.current.handleEnter;

    act(() => {
      store.dispatch({
        type: "presence/syncActiveAndBenchRoster",
        payload: { active: [], bench: ["player-1"] },
      });
    });

    await act(async () => {
      await capturedHandleEnter();
    });

    expect(mockRecordGameEvent).not.toHaveBeenCalled();
    expect(result.current.selectedPlayerId).toBeNull();

    // Verify render-time clearing as well when activeLineupIds is empty and benchLineupIds is populated
    act(() => {
      result.current.setSelectedPlayerId("player-1");
    });
    rerender();

    expect(result.current.selectedPlayerId).toBeNull();
  });
});

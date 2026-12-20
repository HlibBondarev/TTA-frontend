import matchReducer, {
  setActiveMatch,
  updateScores,
  startPeriodState,
  endPeriodState,
  setPeriodStatePayload,
  incrementPeriodNumber,
  decrementPeriodNumber,
  startStoppageState,
  endStoppageState,
  incrementSequence,
  setGlobalSequenceNumber,
  resetMatchState,
  addRecentAction,
  setRecentActions,
  updateRecentAction,
  deleteRecentAction,
  type ActionEntry,
  type MatchState,
} from "../store/matchSlice";

describe("matchSlice Reducers", () => {
  const initialState: MatchState = {
    activeMatchId: null,
    activeTeamId: null,
    periodNumber: 1,
    homeScore: 0,
    guestScore: 0,
    isPeriodActive: false,
    isInsideStoppage: false,
    stoppageStartedAt: null,
    isPeriodEnded: false,
    globalSequenceNumber: 0,
    recentActions: [],
    hydrationVersion: 0,
  };

  const STOPPAGE_STARTED_AT = "2026-09-03T10:05:00.000Z";

  const stoppedState: MatchState = {
    ...initialState,
    isPeriodActive: true,
    isInsideStoppage: true,
    stoppageStartedAt: STOPPAGE_STARTED_AT,
  };

  const sampleAction: ActionEntry = {
    id: "act-1",
    playerNumber: 7,
    actionName: "Pass",
    isPositive: true,
    timestamp: "2026-08-19T10:00:00.000Z",
    matchLineupId: "lineup-1",
    eventDefinitionId: "def-1",
    isLeadToGoal: false,
    isSynced: 0,
    periodNumber: 1,
  };

  it("should return the initial state on first run", () => {
    expect(matchReducer(undefined, { type: "unknown" })).toEqual(initialState);
  });

  it("should set the active match and active team, and reset tracking counters", () => {
    const customState: MatchState = {
      ...initialState,
      periodNumber: 3,
      isPeriodEnded: true,
      globalSequenceNumber: 15,
    };

    const nextState = matchReducer(
      customState,
      setActiveMatch({
        matchId: "test-match-uuid",
        teamId: "test-team-uuid",
      }),
    );

    expect(nextState.activeMatchId).toBe("test-match-uuid");
    expect(nextState.activeTeamId).toBe("test-team-uuid");
    expect(nextState.periodNumber).toBe(1);
    expect(nextState.isPeriodEnded).toBe(false);
    expect(nextState.globalSequenceNumber).toBe(0);
  });

  it("should restore the recovered periodNumber when provided on setActiveMatch", () => {
    const nextState = matchReducer(
      initialState,
      setActiveMatch({ matchId: "m-1", teamId: "t-1", periodNumber: 3 }),
    );

    expect(nextState.periodNumber).toBe(3);
  });

  it.each([0, -2, Number.NaN])(
    "should default periodNumber to 1 when setActiveMatch receives %s",
    (periodNumber) => {
      const nextState = matchReducer(
        { ...initialState, periodNumber: 4 },
        setActiveMatch({ matchId: "m-1", teamId: "t-1", periodNumber }),
      );

      expect(nextState.periodNumber).toBe(1);
    },
  );

  it("should default periodNumber to 1 when it is omitted or the payload is null", () => {
    const customState: MatchState = { ...initialState, periodNumber: 4 };

    expect(
      matchReducer(customState, setActiveMatch({ matchId: "m", teamId: "t" }))
        .periodNumber,
    ).toBe(1);
    expect(matchReducer(customState, setActiveMatch(null)).periodNumber).toBe(
      1,
    );
  });

  it("should clear stoppageStartedAt when switching the active match", () => {
    const nextState = matchReducer(
      stoppedState,
      setActiveMatch({ matchId: "match-2", teamId: "team-2" }),
    );

    expect(nextState.isInsideStoppage).toBe(false);
    expect(nextState.stoppageStartedAt).toBeNull();
  });

  it("should reset active match and active team when passing null payload", () => {
    const populatedState: MatchState = {
      ...initialState,
      activeMatchId: "active-match-123",
      activeTeamId: "active-team-456",
    };

    const nextState = matchReducer(populatedState, setActiveMatch(null));

    expect(nextState.activeMatchId).toBeNull();
    expect(nextState.activeTeamId).toBeNull();
  });

  it("should handle updating match scores", () => {
    const nextState = matchReducer(
      initialState,
      updateScores({ homeScore: 5, guestScore: 3 }),
    );

    expect(nextState.homeScore).toBe(5);
    expect(nextState.guestScore).toBe(3);
  });

  it("should handle starting and ending a period", () => {
    const stateStarted = matchReducer(initialState, startPeriodState());
    expect(stateStarted.isPeriodActive).toBe(true);
    expect(stateStarted.isInsideStoppage).toBe(false);
    expect(stateStarted.isPeriodEnded).toBe(false);

    const stateEnded = matchReducer(stateStarted, endPeriodState());
    expect(stateEnded.isPeriodActive).toBe(false);
    expect(stateEnded.isInsideStoppage).toBe(false);
    expect(stateEnded.isPeriodEnded).toBe(true);
  });

  it("should handle setPeriodStatePayload to explicitly sync period flags and period number", () => {
    const nextState = matchReducer(
      initialState,
      setPeriodStatePayload({
        isPeriodActive: false,
        isInsideStoppage: false,
        isPeriodEnded: true,
        periodNumber: 2,
      }),
    );

    expect(nextState.isPeriodActive).toBe(false);
    expect(nextState.isInsideStoppage).toBe(false);
    expect(nextState.isPeriodEnded).toBe(true);
    expect(nextState.periodNumber).toBe(2);
  });

  it("should ignore invalid or undefined periodNumber in setPeriodStatePayload", () => {
    const nextStateWithoutNumber = matchReducer(
      { ...initialState, periodNumber: 2 },
      setPeriodStatePayload({
        isPeriodActive: true,
        isInsideStoppage: false,
        isPeriodEnded: false,
      }),
    );
    expect(nextStateWithoutNumber.periodNumber).toBe(2);

    const nextStateWithInvalidNumber = matchReducer(
      { ...initialState, periodNumber: 2 },
      setPeriodStatePayload({
        isPeriodActive: true,
        isInsideStoppage: false,
        isPeriodEnded: false,
        periodNumber: 0,
      }),
    );
    expect(nextStateWithInvalidNumber.periodNumber).toBe(2);
  });

  it("should handle period number navigation safely", () => {
    const stateInc = matchReducer(initialState, incrementPeriodNumber());
    expect(stateInc.periodNumber).toBe(2);

    const stateDec = matchReducer(stateInc, decrementPeriodNumber());
    expect(stateDec.periodNumber).toBe(1);

    const stateSafe = matchReducer(stateDec, decrementPeriodNumber());
    expect(stateSafe.periodNumber).toBe(1);
  });

  it("should handle stoppage state transitions", () => {
    const stateStart = matchReducer(initialState, startStoppageState());
    expect(stateStart.isInsideStoppage).toBe(true);
    expect(stateStart.stoppageStartedAt).toBeNull();

    const stateEnd = matchReducer(stateStart, endStoppageState());
    expect(stateEnd.isInsideStoppage).toBe(false);
    expect(stateEnd.stoppageStartedAt).toBeNull();
  });

  it("should record the stoppage start timestamp passed to startStoppageState", () => {
    const stateStart = matchReducer(
      initialState,
      startStoppageState(STOPPAGE_STARTED_AT),
    );
    expect(stateStart.isInsideStoppage).toBe(true);
    expect(stateStart.stoppageStartedAt).toBe(STOPPAGE_STARTED_AT);

    const stateEnd = matchReducer(stateStart, endStoppageState());
    expect(stateEnd.stoppageStartedAt).toBeNull();
  });

  it("should keep the known stoppage start when startStoppageState is called without a payload", () => {
    const nextState = matchReducer(stoppedState, startStoppageState());
    expect(nextState.isInsideStoppage).toBe(true);
    expect(nextState.stoppageStartedAt).toBe(STOPPAGE_STARTED_AT);
  });

  it("should clear stoppageStartedAt when a period starts or ends", () => {
    expect(
      matchReducer(stoppedState, startPeriodState()).stoppageStartedAt,
    ).toBeNull();
    expect(
      matchReducer(stoppedState, endPeriodState()).stoppageStartedAt,
    ).toBeNull();
  });

  it("should restore stoppageStartedAt from setPeriodStatePayload only while inside a stoppage", () => {
    const restoredState = matchReducer(
      initialState,
      setPeriodStatePayload({
        isPeriodActive: true,
        isInsideStoppage: true,
        isPeriodEnded: false,
        stoppageStartedAt: STOPPAGE_STARTED_AT,
      }),
    );
    expect(restoredState.isInsideStoppage).toBe(true);
    expect(restoredState.stoppageStartedAt).toBe(STOPPAGE_STARTED_AT);

    const keptState = matchReducer(
      stoppedState,
      setPeriodStatePayload({
        isPeriodActive: true,
        isInsideStoppage: true,
        isPeriodEnded: false,
      }),
    );
    expect(keptState.stoppageStartedAt).toBe(STOPPAGE_STARTED_AT);

    const resumedState = matchReducer(
      stoppedState,
      setPeriodStatePayload({
        isPeriodActive: true,
        isInsideStoppage: false,
        isPeriodEnded: false,
        stoppageStartedAt: STOPPAGE_STARTED_AT,
      }),
    );
    expect(resumedState.isInsideStoppage).toBe(false);
    expect(resumedState.stoppageStartedAt).toBeNull();
  });

  it("should increment sequence number step-by-step", () => {
    const state1 = matchReducer(initialState, incrementSequence());
    expect(state1.globalSequenceNumber).toBe(1);

    const state2 = matchReducer(state1, incrementSequence());
    expect(state2.globalSequenceNumber).toBe(2);
  });

  it("should explicitly set global sequence number", () => {
    const nextState = matchReducer(initialState, setGlobalSequenceNumber(42));
    expect(nextState.globalSequenceNumber).toBe(42);
  });

  it("should keep every recorded action without truncating the list", () => {
    let currentState: MatchState = initialState;

    for (let i = 1; i <= 11; i++) {
      const actionEntry: ActionEntry = {
        id: `action-${i}`,
        playerNumber: i,
        actionName: `Action ${i}`,
        isPositive: i % 2 === 0,
        timestamp: new Date().toISOString(),
        matchLineupId: `lineup-${i}`,
        eventDefinitionId: `def-${i}`,
        isLeadToGoal: false,
        isSynced: 0,
        periodNumber: 1,
      };
      currentState = matchReducer(currentState, addRecentAction(actionEntry));
    }

    expect(currentState.recentActions).toHaveLength(11);
    expect(currentState.recentActions[0].id).toBe("action-11");
    expect(currentState.recentActions[10].id).toBe("action-1");
  });

  it("should handle setting recent actions array via setRecentActions reducer", () => {
    const actions: ActionEntry[] = [sampleAction];
    const nextState = matchReducer(initialState, setRecentActions(actions));

    expect(nextState.recentActions).toHaveLength(1);
    expect(nextState.recentActions[0].id).toBe("act-1");
  });

  it("should handle updating recent actions via updateRecentAction reducer", () => {
    const stateWithAction = {
      ...initialState,
      recentActions: [sampleAction],
    };

    const nextState = matchReducer(
      stateWithAction,
      updateRecentAction({
        id: "act-1",
        playerNumber: 10,
        actionName: "Goal",
        isLeadToGoal: false,
      }),
    );

    expect(nextState.recentActions[0].playerNumber).toBe(10);
    expect(nextState.recentActions[0].actionName).toBe("Goal");
    expect(nextState.recentActions[0].isLeadToGoal).toBe(false);
  });

  it("should handle deleting recent actions via deleteRecentAction reducer", () => {
    const stateWithAction = {
      ...initialState,
      recentActions: [sampleAction],
    };

    const nextState = matchReducer(
      stateWithAction,
      deleteRecentAction("act-1"),
    );

    expect(nextState.recentActions).toHaveLength(0);
  });

  it("should reset the match state back to its initial state", () => {
    const dirtyState: MatchState = {
      ...initialState,
      activeMatchId: "active-session-uuid",
      activeTeamId: "active-team-uuid",
      periodNumber: 4,
      homeScore: 10,
      guestScore: 8,
      isPeriodActive: true,
      isInsideStoppage: true,
      stoppageStartedAt: STOPPAGE_STARTED_AT,
      isPeriodEnded: true,
      globalSequenceNumber: 42,
    };

    const nextState = matchReducer(dirtyState, resetMatchState());
    expect(nextState).toEqual(initialState);
  });
});

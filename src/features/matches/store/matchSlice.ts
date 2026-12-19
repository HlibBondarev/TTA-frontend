import { createSlice, type PayloadAction } from "@reduxjs/toolkit";

export interface ActionEntry {
  id: string;
  playerNumber: number;
  actionName: string;
  isPositive: boolean;
  timestamp: string;
  matchLineupId: string;
  eventDefinitionId: string;
  isLeadToGoal: boolean;
  isSynced: number; // 0 = Pending, 1 = Synced
  /** Period the action was recorded in; used to scope the ActionsLog to the selected period. */
  periodNumber: number;
}

export interface MatchState {
  activeMatchId: string | null;
  activeTeamId: string | null;
  periodNumber: number;
  homeScore?: number;
  guestScore?: number;
  isPeriodActive: boolean;
  isInsideStoppage: boolean;
  /** ISO timestamp of the active StoppageStart anchor, or null when the clock is running. */
  stoppageStartedAt: string | null;
  isPeriodEnded: boolean;
  globalSequenceNumber: number;
  recentActions: ActionEntry[];
  hydrationVersion?: number;
}

export interface SetActiveMatchPayload {
  matchId: string;
  teamId: string;
  /** Period to select when resuming a match; defaults to 1 when omitted or invalid. */
  periodNumber?: number;
}

export interface SetPeriodStatePayload {
  isPeriodActive: boolean;
  isInsideStoppage: boolean;
  isPeriodEnded: boolean;
  periodNumber?: number;
  stoppageStartedAt?: string | null;
}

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

const resolveInitialPeriod = (periodNumber: number | undefined): number =>
  typeof periodNumber === "number" && periodNumber > 0 ? periodNumber : 1;

const matchSlice = createSlice({
  name: "match",
  initialState,
  reducers: {
    setActiveMatch(state, action: PayloadAction<SetActiveMatchPayload | null>) {
      if (!action.payload) {
        state.activeMatchId = null;
        state.activeTeamId = null;
      } else {
        state.activeMatchId = action.payload.matchId;
        state.activeTeamId = action.payload.teamId;
      }
      state.periodNumber = resolveInitialPeriod(action.payload?.periodNumber);
      state.homeScore = 0;
      state.guestScore = 0;
      state.isPeriodActive = false;
      state.isInsideStoppage = false;
      state.stoppageStartedAt = null;
      state.isPeriodEnded = false;
      state.globalSequenceNumber = 0;
      state.recentActions = [];
      state.hydrationVersion = 0;
    },
    updateScores(
      state,
      action: PayloadAction<{ homeScore: number; guestScore: number }>,
    ) {
      state.homeScore = action.payload.homeScore;
      state.guestScore = action.payload.guestScore;
    },
    startPeriodState(state) {
      state.isPeriodActive = true;
      state.isInsideStoppage = false;
      state.stoppageStartedAt = null;
      state.isPeriodEnded = false;
    },
    endPeriodState(state) {
      state.isPeriodActive = false;
      state.isInsideStoppage = false;
      state.stoppageStartedAt = null;
      state.isPeriodEnded = true;
    },
    setPeriodStatePayload(state, action: PayloadAction<SetPeriodStatePayload>) {
      state.isPeriodActive = action.payload.isPeriodActive;
      state.isInsideStoppage = action.payload.isInsideStoppage;
      state.stoppageStartedAt = action.payload.isInsideStoppage
        ? (action.payload.stoppageStartedAt ?? state.stoppageStartedAt)
        : null;
      state.isPeriodEnded = action.payload.isPeriodEnded;
      if (
        typeof action.payload.periodNumber === "number" &&
        action.payload.periodNumber > 0
      ) {
        state.periodNumber = action.payload.periodNumber;
      }
    },
    incrementPeriodNumber(state) {
      if (!state.isPeriodActive) {
        state.periodNumber += 1;
      }
    },
    decrementPeriodNumber(state) {
      if (!state.isPeriodActive && state.periodNumber > 1) {
        state.periodNumber -= 1;
      }
    },
    startStoppageState(state, action: PayloadAction<string | undefined>) {
      state.isInsideStoppage = true;
      state.stoppageStartedAt = action.payload ?? state.stoppageStartedAt;
    },
    endStoppageState(state) {
      state.isInsideStoppage = false;
      state.stoppageStartedAt = null;
    },
    incrementSequence(state) {
      state.globalSequenceNumber += 1;
    },
    setGlobalSequenceNumber(state, action: PayloadAction<number>) {
      state.globalSequenceNumber = action.payload;
    },
    addRecentAction(state, action: PayloadAction<ActionEntry>) {
      state.recentActions = [action.payload, ...state.recentActions];
    },
    setRecentActions(state, action: PayloadAction<ActionEntry[]>) {
      state.recentActions = action.payload;
    },
    updateRecentAction(
      state,
      action: PayloadAction<Partial<ActionEntry> & { id: string }>,
    ) {
      const index = state.recentActions.findIndex(
        (a) => a.id === action.payload.id,
      );
      if (index !== -1) {
        state.recentActions[index] = {
          ...state.recentActions[index],
          ...action.payload,
        };
      }
    },
    deleteRecentAction(state, action: PayloadAction<string>) {
      state.recentActions = state.recentActions.filter(
        (a) => a.id !== action.payload,
      );
    },
    incrementHydrationVersion(state) {
      state.hydrationVersion = (state.hydrationVersion || 0) + 1;
    },
    resetMatchState() {
      return initialState;
    },
  },
});

export const {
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
  addRecentAction,
  setRecentActions,
  updateRecentAction,
  deleteRecentAction,
  incrementHydrationVersion,
  resetMatchState,
} = matchSlice.actions;

export default matchSlice.reducer;

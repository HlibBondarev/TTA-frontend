import Dexie, { type Table } from "dexie";
import type { components } from "../api/types";

export type FoulImpact = components["schemas"]["FoulImpact"];
/** How the possession changes with an event, from the view of the team of the event. */
export type PossessionChange = components["schemas"]["PossessionChange"];

export interface SportLookup {
  id: string;
  name: string;
  shortName: string;
  defaultConfigId: string;
}

export interface PlayerLookup {
  id: string;
  homeClubId: string;
  firstName: string;
  lastName: string;
  birthDate: string;
  gender: number;
  createdAt: string;
}

export interface PlayerRosterLookup {
  id: string;
  playerId: string;
  tournamentId: string;
  teamId: string;
  number: number;
  positionId: string;
  createdAt: string;
}

export interface TeamLookup {
  id: string;
  clubId: string;
  sportId: string;
  name: string;
  minBirthYear: number | null;
  gender: number;
  createdAt: string;
}

export interface TournamentLookup {
  id: string;
  sportId: string;
  configurationId: string;
  cityId: string;
  ownerId: string;
  name: string;
  startDate: string;
  endDate: string | null;
  createdAt: string;
}

export interface SportConfigurationLookup {
  id: string;
  sportId: string;
  usesCleanTime: boolean;
  periodsCount: number;
  periodDurationMinutes: number;
  fieldSize: string;
  rosterLimit: number;
  lineupLimit: number;
  activePlayersLimit: number;
  maxPersonalFouls?: number | null;
  playground?: string | null;
  shotMap?: string | null;
  fieldLength?: number;
  fieldWidth?: number;
}

export interface MatchLookup {
  id: string;
  tournamentId: string;
  homeTeamId: string;
  guestTeamId: string;
  scheduledAt: string;
  matchNumber: string | null;
  venue: string | null;
  temperature: number | null;
  homeScore: number | null;
  guestScore: number | null;
  createdAt: string;
  /** Location of the match review video published by Match Studio. */
  reviewVideoUrl?: string | null;
  userId?: string;
  trackedTeamId?: string;
  selectedTeamId?: string;
  /**
   * `true` while the record backs an active local tracking session (draft),
   * `false` for cached finalized matches. Legacy records omit the flag and are
   * classified by their recorded scores instead.
   */
  isLocalDraft?: boolean;
}

export interface TrackedMatch extends MatchLookup {
  trackedTeamId?: string;
  selectedTeamId?: string;
}

export interface MatchLineupLookup {
  id: string;
  matchId: string;
  playerRosterId: string | null;
  number: number;
  positionId: string | null;
}

export interface EventDefinitionLookup {
  id: string;
  sportId: string;
  name: string;
  shortName: string;
  isPositive: boolean;
  isShot: boolean;
  isCustom?: boolean;
  ownerId?: string | null;
  sortOrder?: number;
  score?: number;
  foulImpact?: FoulImpact;
  penaltyDurationSeconds?: number | null;
  /** Team-level events (e.g. a timeout) are excluded from individual player statistics. */
  isTeamEvent?: boolean;
  possessionChange?: PossessionChange;
  /** A standalone own goal, whose score counts for the opponent. */
  isOwnGoal?: boolean;
}

export interface UserEventPresetLookup {
  userId: string;
  eventDefinitionId: string;
  sportId: string;
  sortOrder: number;
  isEnabled: boolean;
  createdAt?: string;
}

export interface GameEvent {
  id: string;
  matchLineupId: string;
  eventDefinitionId: string;
  periodNumber: number;
  eventTimestamp: string;
  isLeadToGoal: boolean;
  locationX?: number | null;
  locationY?: number | null;
  shotLocationX?: number | null;
  shotLocationY?: number | null;
  score?: number;
  foulImpact?: FoulImpact;
  penaltyDurationSeconds?: number | null;
  /** Position of the event in the match review video, in seconds. */
  videoTimeSec?: number | null;
  /** `true` when the clean match time was confirmed manually and must not be recalculated. */
  isNormalizedTimeLocked?: boolean;
  createdAt: string;
  sequenceNumber: number;
  isSynced: number;
}

export interface TimeAnchor {
  id: string;
  matchId: string;
  teamId: string;
  periodNumber: number;
  type: number;
  timestamp: string;
  /** Position of the anchor in the match review video, in seconds. */
  videoTimeSec?: number | null;
  sequenceNumber: number;
  isSynced: number;
}

export interface PlayerPresence {
  id: string;
  matchLineupId: string;
  periodNumber: number;
  timeIn: string;
  timeOut: string | null;
  /** Entry position in the match review video, in seconds. */
  timeInVideoSec?: number | null;
  /** Exit position in the match review video, in seconds. */
  timeOutVideoSec?: number | null;
  sequenceNumber: number;
  isSynced: number;
  /**
   * Local-only marker set when End Period closed this presence. Undoing the
   * period end reopens exactly these presences; exits recorded earlier
   * (substitutions, disciplinary exits) never carry it. It is not indexed
   * and never sent to the backend.
   */
  closedByPeriodEnd?: boolean;
}

export interface SyncQueueItem {
  id?: number;
  actionType: "POST" | "PUT" | "DELETE";
  endpoint: string;
  payload: string;
  createdAt: string;
}

export class TTADatabase extends Dexie {
  sports!: Table<SportLookup, string>;
  players!: Table<PlayerLookup, string>;
  playerrosters!: Table<PlayerRosterLookup, string>;
  teams!: Table<TeamLookup, string>;
  matches!: Table<MatchLookup, string>;
  matchlineups!: Table<MatchLineupLookup, string>;
  eventdefinitions!: Table<EventDefinitionLookup, string>;
  usereventpresets!: Table<UserEventPresetLookup, [string, string]>;
  gameevents!: Table<GameEvent, string>;
  timeanchors!: Table<TimeAnchor, string>;
  playerpresences!: Table<PlayerPresence, string>;
  syncQueue!: Table<SyncQueueItem, number>;
  tournaments!: Table<TournamentLookup, string>;
  sportconfigurations!: Table<SportConfigurationLookup, string>;

  constructor() {
    super("TTADatabase");

    this.version(1).stores({
      sports: "id, name, shortName",
      players: "id, homeClubId, lastName",
      playerrosters: "id, playerId, tournamentId, teamId, number",
      teams: "id, clubId, sportId",
      matches: "id, tournamentId, homeTeamId, guestTeamId, scheduledAt, userId",
      matchlineups: "id, matchId, playerRosterId, number",
      eventdefinitions: "id, sportId, shortName, ownerId",
      usereventpresets:
        "[userId+eventDefinitionId], userId, sportId, eventDefinitionId, [userId+sportId]",
      gameevents:
        "id, matchLineupId, eventDefinitionId, periodNumber, sequenceNumber, isSynced",
      timeanchors:
        "id, matchId, teamId, [matchId+teamId], periodNumber, sequenceNumber, isSynced",
      playerpresences:
        "id, matchLineupId, periodNumber, [matchLineupId+periodNumber], sequenceNumber, isSynced",
      syncQueue: "++id, actionType, createdAt",
      tournaments: "id, sportId, configurationId",
      sportconfigurations: "id, sportId",
    });
  }
}

export const db = new TTADatabase();

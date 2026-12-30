import Dexie from "dexie";
import { afterEach, describe, expect, it } from "vitest";
import {
  TTADatabase,
  type EventDefinitionLookup,
  type GameEvent,
  type MatchLookup,
  type PlayerPresence,
  type TimeAnchor,
} from "../../db/ttaDatabase";

const DATABASE_NAME = "TTADatabase";

const legacyMatch: MatchLookup = {
  id: "m-1",
  tournamentId: "t-1",
  homeTeamId: "home-1",
  guestTeamId: "guest-1",
  scheduledAt: "2026-11-20T10:00:00.000Z",
  matchNumber: null,
  venue: null,
  temperature: null,
  homeScore: null,
  guestScore: null,
  createdAt: "2026-11-20T09:00:00.000Z",
};

const legacyDefinition: EventDefinitionLookup = {
  id: "def-1",
  sportId: "sport-1",
  name: "Timeout",
  shortName: "TO",
  isPositive: true,
  isShot: false,
};

const legacyEvent: GameEvent = {
  id: "e-1",
  matchLineupId: "l-1",
  eventDefinitionId: "def-1",
  periodNumber: 1,
  eventTimestamp: "2026-11-20T10:01:00.000Z",
  isLeadToGoal: false,
  createdAt: "2026-11-20T10:01:00.000Z",
  sequenceNumber: 1,
  isSynced: 1,
};

const legacyAnchor: TimeAnchor = {
  id: "a-1",
  matchId: "m-1",
  teamId: "home-1",
  periodNumber: 1,
  type: 0,
  timestamp: "2026-11-20T10:00:00.000Z",
  sequenceNumber: 1,
  isSynced: 1,
};

const legacyPresence: PlayerPresence = {
  id: "p-1",
  matchLineupId: "l-1",
  periodNumber: 1,
  timeIn: "2026-11-20T10:00:00.000Z",
  timeOut: null,
  sequenceNumber: 1,
  isSynced: 1,
};

describe("TTADatabase", () => {
  let database: TTADatabase | null = null;

  const openDatabase = async (): Promise<TTADatabase> => {
    database = new TTADatabase();
    await database.open();
    return database;
  };

  afterEach(async () => {
    database?.close();
    database = null;
    await Dexie.delete(DATABASE_NAME);
  });

  it("should stay on schema version 1", async () => {
    const db = await openDatabase();

    expect(db.verno).toBe(1);
  });

  it("should keep records stored before the Match Studio fields existed", async () => {
    const before = await openDatabase();
    await before.matches.put(legacyMatch);
    await before.eventdefinitions.put(legacyDefinition);
    await before.gameevents.put(legacyEvent);
    await before.timeanchors.put(legacyAnchor);
    await before.playerpresences.put(legacyPresence);
    before.close();

    const after = await openDatabase();

    expect(await after.matches.get("m-1")).toEqual(legacyMatch);
    expect(await after.eventdefinitions.get("def-1")).toEqual(legacyDefinition);
    expect(await after.gameevents.get("e-1")).toEqual(legacyEvent);
    expect(await after.timeanchors.get("a-1")).toEqual(legacyAnchor);
    expect(await after.playerpresences.get("p-1")).toEqual(legacyPresence);
  });

  it("should store the optional Match Studio fields without an index", async () => {
    const db = await openDatabase();
    const match = {
      ...legacyMatch,
      reviewVideoUrl: "https://videos.example/match.mp4",
    };
    const event = {
      ...legacyEvent,
      videoTimeSec: 42.75,
      isNormalizedTimeLocked: true,
    };
    const presence = {
      ...legacyPresence,
      timeInVideoSec: 3.25,
      timeOutVideoSec: null,
    };

    await db.matches.put(match);
    const definition = {
      ...legacyDefinition,
      isTeamEvent: true,
      possessionChange: "Lost" as const,
      isOwnGoal: true,
    };
    await db.eventdefinitions.put(definition);
    await db.gameevents.put(event);
    await db.timeanchors.put({ ...legacyAnchor, videoTimeSec: 12.5 });
    await db.playerpresences.put(presence);

    expect(await db.matches.get("m-1")).toEqual(match);
    expect(await db.eventdefinitions.get("def-1")).toEqual(definition);
    expect(await db.gameevents.get("e-1")).toEqual(event);
    expect((await db.timeanchors.get("a-1"))?.videoTimeSec).toBe(12.5);
    expect(await db.playerpresences.get("p-1")).toEqual(presence);
  });
});

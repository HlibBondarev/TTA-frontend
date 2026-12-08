import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  deleteMatchLocally,
  clearAllLocalMatchData,
} from "../../services/matchCleanupService";
import { db } from "../../db/ttaDatabase";

vi.mock("../../db/ttaDatabase", () => ({
  db: {
    transaction: vi.fn((...args: unknown[]) => {
      const cb = args[args.length - 1] as () => Promise<unknown>;
      return cb() as unknown as ReturnType<typeof db.transaction>;
    }),
    matches: {
      delete: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn().mockResolvedValue(undefined),
    },
    matchlineups: {
      where: vi.fn().mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([]),
        }),
      }),
      bulkDelete: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn().mockResolvedValue(undefined),
    },
    gameevents: {
      filter: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
      }),
      bulkDelete: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn().mockResolvedValue(undefined),
    },
    timeanchors: {
      where: vi.fn().mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([]),
        }),
      }),
      bulkDelete: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn().mockResolvedValue(undefined),
    },
    playerpresences: {
      filter: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
      }),
      bulkDelete: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn().mockResolvedValue(undefined),
    },
    syncQueue: {
      toArray: vi.fn().mockResolvedValue([]),
      bulkDelete: vi.fn().mockResolvedValue(undefined),
    },
  },
}));

describe("Match Cleanup Service", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    vi.mocked(db.matchlineups.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
      }),
    } as unknown as ReturnType<typeof db.matchlineups.where>);

    vi.mocked(db.gameevents.filter).mockReturnValue({
      toArray: vi.fn().mockResolvedValue([]),
    } as unknown as ReturnType<typeof db.gameevents.filter>);

    vi.mocked(db.playerpresences.filter).mockReturnValue({
      toArray: vi.fn().mockResolvedValue([]),
    } as unknown as ReturnType<typeof db.playerpresences.filter>);

    vi.mocked(db.timeanchors.where).mockReturnValue({
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
      }),
    } as unknown as ReturnType<typeof db.timeanchors.where>);

    vi.mocked(db.syncQueue.toArray).mockResolvedValue([] as never);
  });

  describe("deleteMatchLocally", () => {
    it("throws an error if matchId is empty or whitespace", async () => {
      await expect(deleteMatchLocally("")).rejects.toThrow(
        "Match ID is required for local cleanup.",
      );
      await expect(deleteMatchLocally("   ")).rejects.toThrow(
        "Match ID is required for local cleanup.",
      );
    });

    it("throws an error and aborts cleanup when unsynced events exist", async () => {
      const mockLineups = [{ id: "lineup-1", matchId: "match-123" }];
      const mockUnsyncedEvents = [
        { id: "event-1", matchLineupId: "lineup-1", isSynced: 0 },
      ];

      vi.mocked(db.matchlineups.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue(mockLineups),
        }),
      } as unknown as ReturnType<typeof db.matchlineups.where>);

      vi.mocked(db.gameevents.filter).mockReturnValue({
        toArray: vi.fn().mockResolvedValue(mockUnsyncedEvents),
      } as unknown as ReturnType<typeof db.gameevents.filter>);

      await expect(deleteMatchLocally("match-123")).rejects.toThrow(
        "Cannot delete match match-123 locally: synchronization is incomplete. Unsynced items exist (events: 1, anchors: 0, presences: 0, queue: 0).",
      );

      expect(db.matches.delete).not.toHaveBeenCalled();
      expect(db.gameevents.bulkDelete).not.toHaveBeenCalled();
    });

    it("throws an error and aborts cleanup when unsynced presences exist", async () => {
      const mockLineups = [{ id: "lineup-1", matchId: "match-123" }];
      const mockUnsyncedPresences = [
        { id: "presence-1", matchLineupId: "lineup-1", isSynced: 0 },
      ];

      vi.mocked(db.matchlineups.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue(mockLineups),
        }),
      } as unknown as ReturnType<typeof db.matchlineups.where>);

      vi.mocked(db.playerpresences.filter).mockReturnValue({
        toArray: vi.fn().mockResolvedValue(mockUnsyncedPresences),
      } as unknown as ReturnType<typeof db.playerpresences.filter>);

      await expect(deleteMatchLocally("match-123")).rejects.toThrow(
        "Cannot delete match match-123 locally: synchronization is incomplete. Unsynced items exist (events: 0, anchors: 0, presences: 1, queue: 0).",
      );

      expect(db.matches.delete).not.toHaveBeenCalled();
      expect(db.playerpresences.bulkDelete).not.toHaveBeenCalled();
    });

    it("throws an error and aborts cleanup when unsynced anchors exist", async () => {
      const mockUnsyncedAnchors = [
        { id: "anchor-1", matchId: "match-123", isSynced: 0 },
      ];

      vi.mocked(db.timeanchors.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue(mockUnsyncedAnchors),
        }),
      } as unknown as ReturnType<typeof db.timeanchors.where>);

      await expect(deleteMatchLocally("match-123")).rejects.toThrow(
        "Cannot delete match match-123 locally: synchronization is incomplete. Unsynced items exist (events: 0, anchors: 1, presences: 0, queue: 0).",
      );

      expect(db.matches.delete).not.toHaveBeenCalled();
      expect(db.timeanchors.bulkDelete).not.toHaveBeenCalled();
    });

    it("throws an error and aborts cleanup when pending queue items exist", async () => {
      const mockQueueItems = [
        { id: 1, endpoint: "/Matches/match-123/events", actionType: "POST" },
      ];

      vi.mocked(db.syncQueue.toArray).mockResolvedValue(
        mockQueueItems as never,
      );

      await expect(deleteMatchLocally("match-123")).rejects.toThrow(
        "Cannot delete match match-123 locally: synchronization is incomplete. Unsynced items exist (events: 0, anchors: 0, presences: 0, queue: 1).",
      );

      expect(db.matches.delete).not.toHaveBeenCalled();
      expect(db.syncQueue.bulkDelete).not.toHaveBeenCalled();
    });

    it("does not block cleanup or delete queue items for other matches sharing an ID prefix", async () => {
      const mockQueueItems = [
        { id: 1, endpoint: "/Matches/match-1234/events", actionType: "POST" },
      ];

      vi.mocked(db.syncQueue.toArray).mockResolvedValue(
        mockQueueItems as never,
      );

      await deleteMatchLocally("match-123");

      expect(db.matches.delete).toHaveBeenCalledWith("match-123");
      expect(db.syncQueue.bulkDelete).not.toHaveBeenCalled();
    });

    it("deletes all associated entities for a given fully-synced match ID", async () => {
      const mockLineups = [
        { id: "lineup-1", matchId: "match-123" },
        { id: "lineup-2", matchId: "match-123" },
      ];
      const mockEvents = [
        { id: "event-1", matchLineupId: "lineup-1", isSynced: 1 },
        { id: "event-2", matchLineupId: "lineup-2", isSynced: 1 },
      ];
      const mockPresences = [
        { id: "presence-1", matchLineupId: "lineup-1", isSynced: 1 },
      ];
      const mockAnchors = [
        { id: "anchor-1", matchId: "match-123", isSynced: 1 },
      ];

      vi.mocked(db.matchlineups.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue(mockLineups),
        }),
      } as unknown as ReturnType<typeof db.matchlineups.where>);

      vi.mocked(db.gameevents.filter)
        .mockReturnValueOnce({
          toArray: vi.fn().mockResolvedValue([]),
        } as unknown as ReturnType<typeof db.gameevents.filter>)
        .mockReturnValueOnce({
          toArray: vi.fn().mockResolvedValue(mockEvents),
        } as unknown as ReturnType<typeof db.gameevents.filter>);

      vi.mocked(db.playerpresences.filter)
        .mockReturnValueOnce({
          toArray: vi.fn().mockResolvedValue([]),
        } as unknown as ReturnType<typeof db.playerpresences.filter>)
        .mockReturnValueOnce({
          toArray: vi.fn().mockResolvedValue(mockPresences),
        } as unknown as ReturnType<typeof db.playerpresences.filter>);

      vi.mocked(db.timeanchors.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue(mockAnchors),
        }),
      } as unknown as ReturnType<typeof db.timeanchors.where>);

      vi.mocked(db.syncQueue.toArray).mockResolvedValue([] as never);

      await deleteMatchLocally("match-123");

      expect(db.gameevents.bulkDelete).toHaveBeenCalledWith([
        "event-1",
        "event-2",
      ]);
      expect(db.playerpresences.bulkDelete).toHaveBeenCalledWith([
        "presence-1",
      ]);
      expect(db.timeanchors.bulkDelete).toHaveBeenCalledWith(["anchor-1"]);
      expect(db.matchlineups.bulkDelete).toHaveBeenCalledWith([
        "lineup-1",
        "lineup-2",
      ]);
      expect(db.matches.delete).toHaveBeenCalledWith("match-123");
    });

    it("allows deletion when force option is true even if unsynced items exist", async () => {
      const mockLineups = [{ id: "lineup-1", matchId: "match-123" }];
      const mockEvents = [
        { id: "event-1", matchLineupId: "lineup-1", isSynced: 0 },
      ];

      vi.mocked(db.matchlineups.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue(mockLineups),
        }),
      } as unknown as ReturnType<typeof db.matchlineups.where>);

      vi.mocked(db.gameevents.filter).mockReturnValue({
        toArray: vi.fn().mockResolvedValue(mockEvents),
      } as unknown as ReturnType<typeof db.gameevents.filter>);

      vi.mocked(db.timeanchors.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([]),
        }),
      } as unknown as ReturnType<typeof db.timeanchors.where>);

      vi.mocked(db.syncQueue.toArray).mockResolvedValue([] as never);

      await deleteMatchLocally("match-123", { force: true });

      expect(db.matches.delete).toHaveBeenCalledWith("match-123");
      expect(db.gameevents.bulkDelete).toHaveBeenCalledWith(["event-1"]);
    });
  });

  describe("team-scoped anchor cleanup", () => {
    const matchId = "match-dual";
    const homeAnchors = [
      { id: "home-a1", matchId, teamId: "team-home", isSynced: 1 },
      { id: "home-a2", matchId, teamId: "team-home", isSynced: 1 },
    ];
    const guestAnchors = [
      { id: "guest-a1", matchId, teamId: "team-guest", isSynced: 0 },
    ];

    const mockAnchorIndexes = () => {
      const equalsByIndex = new Map<string, ReturnType<typeof vi.fn>>();
      vi.mocked(db.timeanchors.where).mockImplementation(((index: string) => {
        const equals = vi.fn().mockReturnValue({
          toArray: vi
            .fn()
            .mockResolvedValue(
              index === "[matchId+teamId]"
                ? homeAnchors
                : [...homeAnchors, ...guestAnchors],
            ),
        });
        equalsByIndex.set(index, equals);
        return { equals };
      }) as unknown as typeof db.timeanchors.where);
      return equalsByIndex;
    };

    it("checks and deletes only the given team's anchors when teamId is provided", async () => {
      const equalsByIndex = mockAnchorIndexes();

      await deleteMatchLocally(matchId, { teamId: " team-home " });

      expect(db.timeanchors.where).toHaveBeenCalledWith("[matchId+teamId]");
      expect(db.timeanchors.where).not.toHaveBeenCalledWith("matchId");
      expect(equalsByIndex.get("[matchId+teamId]")).toHaveBeenCalledWith([
        matchId,
        "team-home",
      ]);
      expect(db.timeanchors.bulkDelete).toHaveBeenCalledWith([
        "home-a1",
        "home-a2",
      ]);
    });

    it("keeps full-match anchor validation when teamId is omitted", async () => {
      mockAnchorIndexes();

      await expect(deleteMatchLocally(matchId)).rejects.toThrow(/anchors: 1/);

      expect(db.timeanchors.where).toHaveBeenCalledWith("matchId");
      expect(db.timeanchors.bulkDelete).not.toHaveBeenCalled();
    });

    it("deletes every anchor of the match when forced without teamId", async () => {
      mockAnchorIndexes();

      await deleteMatchLocally(matchId, { force: true });

      expect(db.timeanchors.bulkDelete).toHaveBeenCalledWith([
        "home-a1",
        "home-a2",
        "guest-a1",
      ]);
    });
  });

  describe("clearAllLocalMatchData", () => {
    it("clears all match tables and removes match items from syncQueue", async () => {
      const mockSyncItems = [
        { id: 10, endpoint: "/Matches/m1/events" },
        { id: 20, endpoint: "/Users/me/profile" },
      ];

      vi.mocked(db.syncQueue.toArray).mockResolvedValue(mockSyncItems as never);

      await clearAllLocalMatchData();

      expect(db.gameevents.clear).toHaveBeenCalled();
      expect(db.playerpresences.clear).toHaveBeenCalled();
      expect(db.timeanchors.clear).toHaveBeenCalled();
      expect(db.matchlineups.clear).toHaveBeenCalled();
      expect(db.matches.clear).toHaveBeenCalled();
      expect(db.syncQueue.bulkDelete).toHaveBeenCalledWith([10]);
    });
  });
});

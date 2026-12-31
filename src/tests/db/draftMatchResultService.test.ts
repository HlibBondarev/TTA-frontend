import { beforeEach, describe, expect, it } from "vitest";
import { persistDraftMatchResult } from "../../db/draftMatchResultService";
import { db } from "../../db/ttaDatabase";

const MATCH_ID = "match-1";
const STORED_URL = "https://local.example.com/match.mp4";
const RESULT = { homeScore: 7, guestScore: 5, temperature: 24 };

describe("persistDraftMatchResult", () => {
  beforeEach(async () => {
    await db.matches.clear();
    await db.matches.put({
      id: MATCH_ID,
      tournamentId: "tournament-1",
      homeTeamId: "team-1",
      guestTeamId: "team-2",
      scheduledAt: "2026-12-05T10:00:00Z",
      matchNumber: null,
      venue: null,
      temperature: null,
      homeScore: null,
      guestScore: null,
      createdAt: "2026-12-05T10:00:00Z",
      reviewVideoUrl: STORED_URL,
    });
  });

  it.each(["https://server.example.com/match.mp4", null])(
    "stores the review video URL %s together with the result",
    async (reviewVideoUrl) => {
      await persistDraftMatchResult(MATCH_ID, { ...RESULT, reviewVideoUrl });

      expect(await db.matches.get(MATCH_ID)).toMatchObject({
        ...RESULT,
        reviewVideoUrl,
        isLocalDraft: true,
      });
    },
  );

  it.each([
    ["omits it", RESULT],
    ["does not know it", { ...RESULT, reviewVideoUrl: undefined }],
  ])(
    "keeps the stored review video URL when the caller %s",
    async (_name, result) => {
      await persistDraftMatchResult(MATCH_ID, result);

      expect(await db.matches.get(MATCH_ID)).toMatchObject({
        ...RESULT,
        reviewVideoUrl: STORED_URL,
        isLocalDraft: true,
      });
    },
  );
});

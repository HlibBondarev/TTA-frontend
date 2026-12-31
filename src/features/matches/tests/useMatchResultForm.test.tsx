import type { ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../../api/client";
import { persistDraftMatchResult } from "../../../db/draftMatchResultService";
import { db, type MatchLookup } from "../../../db/ttaDatabase";
import { matchFinalizationService } from "../../../services/matchFinalizationService";
import {
  useMatchResultForm,
  type FinalizedMatchContext,
} from "../hooks/useMatchResultForm";
import matchReducer, { setActiveMatch } from "../store/matchSlice";

vi.mock("@auth0/auth0-react", () => ({
  useAuth0: () => ({ user: { sub: "user-1" } }),
}));
vi.mock("../../../api/client", () => ({ apiClient: { get: vi.fn() } }));
vi.mock("../../../services/matchFinalizationService", () => ({
  matchFinalizationService: { finalizeMatch: vi.fn() },
}));

const MATCH_ID = "match-1";
const TEAM_ID = "team-1";
const LOCAL_URL = "https://local.example.com/match.mp4";
const SERVER_URL = "https://server.example.com/match.mp4";
const RESULT = { homeScore: 7, guestScore: 5, temperature: 24 };
const MATCH: MatchLookup = {
  id: MATCH_ID,
  tournamentId: "tournament-1",
  homeTeamId: TEAM_ID,
  guestTeamId: "team-2",
  scheduledAt: "2026-12-05T10:00:00Z",
  matchNumber: null,
  venue: null,
  temperature: null,
  homeScore: null,
  guestScore: null,
  createdAt: "2026-12-05T10:00:00Z",
};

const finalizeMatch = vi.mocked(matchFinalizationService.finalizeMatch);
const onFinalized = vi.fn<(context: FinalizedMatchContext) => void>();

const storeLocalMatch = (changes: Partial<MatchLookup> = {}) =>
  db.matches.put({ ...MATCH, isLocalDraft: true, ...changes });
const answerWith = (changes: Partial<MatchLookup>) =>
  vi.mocked(apiClient.get).mockResolvedValue({ ...MATCH, ...changes });

/** Opens the form and waits until it knows whether the result is recorded. */
const openForm = async () => {
  const store = configureStore({ reducer: { match: matchReducer } });
  store.dispatch(setActiveMatch({ matchId: MATCH_ID, teamId: TEAM_ID }));
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  const form = renderHook(() => useMatchResultForm({ onFinalized }), {
    wrapper,
  });
  await waitFor(() => expect(form.result.current.isFormValid).toBe(true));
  return form;
};

type Form = Awaited<ReturnType<typeof openForm>>;
const submit = ({ result }: Form) => act(() => result.current.submit());
const getReportedUrl = () => onFinalized.mock.lastCall?.[0].reviewVideoUrl;

beforeEach(async () => {
  await db.matches.clear();
  vi.mocked(apiClient.get).mockReset();
  finalizeMatch.mockReset().mockResolvedValue(undefined);
  onFinalized.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("review video of a finalized match", () => {
  it.each([
    ["has no result", {}],
    ["has recorded the result", RESULT],
  ])(
    "does not come back when a server that %s has removed it",
    async (_name, serverResult) => {
      await storeLocalMatch({ reviewVideoUrl: LOCAL_URL });
      answerWith({ ...serverResult, reviewVideoUrl: null });

      await submit(await openForm());

      expect(onFinalized).toHaveBeenCalledTimes(1);
      expect(getReportedUrl()).toBeNull();
    },
  );

  it("is still known after the form was cancelled and opened again", async () => {
    await storeLocalMatch();
    answerWith({ ...RESULT, reviewVideoUrl: SERVER_URL });
    const cancelledForm = await openForm();
    cancelledForm.unmount();

    const form = await openForm();
    expect(form.result.current.isResultAlreadyRecorded).toBe(true);
    // The second time the local record has the result, so nobody asks the server.
    expect(apiClient.get).toHaveBeenCalledTimes(1);
    await submit(form);

    expect(getReportedUrl()).toBe(SERVER_URL);
  });
});

describe("review video after a failed finalization", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  const failOnce = (sideEffect: () => unknown) =>
    finalizeMatch.mockImplementationOnce(async () => {
      await sideEffect();
      throw new Error("API Error 409: Conflict");
    });

  const submitTwice = async () => {
    const form = await openForm();
    await submit(form);
    expect(onFinalized).not.toHaveBeenCalled();
    expect(form.result.current.isResultAlreadyRecorded).toBe(true);
    await submit(form);
    expect(onFinalized).toHaveBeenCalledTimes(1);
  };

  it("is the one that the server names when it is asked again", async () => {
    await storeLocalMatch();
    answerWith({ reviewVideoUrl: null });
    failOnce(() => answerWith({ ...RESULT, reviewVideoUrl: SERVER_URL }));

    await submitTwice();

    expect(getReportedUrl()).toBe(SERVER_URL);
  });

  it.each([
    ["keeps the URL of the server", undefined, SERVER_URL],
    ["does not return to a removed URL", LOCAL_URL, null],
  ])(
    "%s when only the scores were stored locally",
    async (_name, localUrl, serverUrl) => {
      await storeLocalMatch({ reviewVideoUrl: localUrl });
      answerWith({ reviewVideoUrl: serverUrl });
      // The service stores the saved result without a URL before a later step fails.
      failOnce(() => persistDraftMatchResult(MATCH_ID, RESULT));

      await submitTwice();

      expect(apiClient.get).toHaveBeenCalledTimes(1);
      expect(getReportedUrl()).toBe(serverUrl);
    },
  );
});

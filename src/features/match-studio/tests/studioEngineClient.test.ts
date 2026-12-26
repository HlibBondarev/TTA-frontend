import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createStudioEngineClient,
  CROP_RESCAN_TIMEOUT_MS,
  PROTOCOL_PARSE_TIMEOUT_MS,
  type StudioEngineClient,
} from "../services/studioEngineClient";
import type { ProtocolParseRequest } from "../types/studioEngineTypes";
import {
  createHealth,
  createProject,
  createSnapshot,
  PROJECT_ID,
} from "./fixtures/studioFixtures";

const BASE_URL = "http://127.0.0.1:8000";
const TEST_KEY = "test-key";
const PROJECT_URL = `${BASE_URL}/v1/studio/projects/${PROJECT_ID}`;

const fetchMock = vi.fn<typeof fetch>();
const onReachability = vi.fn();

const createClient = (): StudioEngineClient =>
  createStudioEngineClient(
    { baseUrl: BASE_URL, apiKey: TEST_KEY },
    onReachability,
  );

const answerWith = (status: number, body?: unknown): void => {
  const text = body === undefined ? null : JSON.stringify(body);
  fetchMock.mockResolvedValueOnce(new Response(text, { status }));
};

/** Never answers, but fails like the browser once the request is aborted. */
const answerNever = (): void => {
  fetchMock.mockImplementationOnce(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError")),
        );
      }),
  );
};

const parseRequest: ProtocolParseRequest = {
  studioSnapshot: createSnapshot(),
  imageBase64: "data:image/png;base64,c2Nhbg==",
  imageMimeType: "image/png",
  homeCapColorHint: null,
};
const reattributeRequest = {
  presences: [],
  goalkeepersByPeriod: {},
  homeCaptainLineupId: null,
  guestCaptainLineupId: null,
  rescanUnresolvedCrops: false,
};
const analyzeRequest = {
  skipPass2: false,
  homeCapColorHint: null,
  period1HomeDefendedSide: null,
};

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("studio engine redirects", () => {
  it.each<[string, (client: StudioEngineClient) => Promise<unknown>]>([
    ["listProjects", (client) => client.listProjects()],
    ["parseProtocol", (client) => client.parseProtocol(parseRequest)],
    ["getHealth", (client) => client.getHealth()],
    ["getDraft", (client) => client.getDraft(PROJECT_ID)],
    [
      "reattribute",
      (client) => client.reattribute(PROJECT_ID, reattributeRequest),
    ],
  ])("never lets %s follow one", async (_name, send) => {
    answerWith(200, {});

    await send(createClient());

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      expect.objectContaining({ redirect: "error" }),
    );
  });
});

describe("studio engine requests", () => {
  const createRequest = { studioSnapshot: { homeLineup: [] } };

  it.each<
    [string, string, string, unknown, (client: StudioEngineClient) => unknown]
  >([
    [
      "listProjects",
      "GET",
      `${BASE_URL}/v1/studio/projects`,
      undefined,
      (client) => client.listProjects(),
    ],
    [
      "createProject",
      "POST",
      `${BASE_URL}/v1/studio/projects`,
      createRequest,
      (client) => client.createProject(createRequest),
    ],
    [
      "getProject",
      "GET",
      PROJECT_URL,
      undefined,
      (client) => client.getProject(PROJECT_ID),
    ],
    [
      "updateProject",
      "PATCH",
      PROJECT_URL,
      { protocol: null },
      (client) => client.updateProject(PROJECT_ID, { protocol: null }),
    ],
    [
      "parseProtocol",
      "POST",
      `${BASE_URL}/v1/studio/protocol/parse`,
      parseRequest,
      (client) => client.parseProtocol(parseRequest),
    ],
    [
      "startStitch",
      "POST",
      `${PROJECT_URL}/stitch`,
      undefined,
      (client) => client.startStitch(PROJECT_ID),
    ],
    [
      "startAnalysis",
      "POST",
      `${PROJECT_URL}/analyze`,
      analyzeRequest,
      (client) => client.startAnalysis(PROJECT_ID, analyzeRequest),
    ],
    [
      "createMediaToken",
      "POST",
      `${PROJECT_URL}/media-token`,
      undefined,
      (client) => client.createMediaToken(PROJECT_ID),
    ],
    [
      "getDraft",
      "GET",
      `${PROJECT_URL}/draft`,
      undefined,
      (client) => client.getDraft(PROJECT_ID),
    ],
    [
      "reattribute",
      "POST",
      `${PROJECT_URL}/reattribute`,
      reattributeRequest,
      (client) => client.reattribute(PROJECT_ID, reattributeRequest),
    ],
  ])("sends %s as %s", async (_name, method, url, body, send) => {
    answerWith(200, { projectId: PROJECT_ID });

    await expect(send(createClient())).resolves.toEqual({
      projectId: PROJECT_ID,
    });

    const [requestedUrl, init] = fetchMock.mock.calls[0];
    expect(requestedUrl).toBe(url);
    expect(init?.method).toBe(method);
    expect(init?.body).toBe(body === undefined ? undefined : JSON.stringify(body));
    expect(init?.headers).toEqual({
      "X-Internal-Api-Key": TEST_KEY,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    });
  });

  it.each<[string, string, (client: StudioEngineClient) => Promise<void>]>([
    ["deleteProject", PROJECT_URL, (client) => client.deleteProject(PROJECT_ID)],
    [
      "cancelStitch",
      `${PROJECT_URL}/stitch`,
      (client) => client.cancelStitch(PROJECT_ID),
    ],
    [
      "cancelAnalysis",
      `${PROJECT_URL}/analyze`,
      (client) => client.cancelAnalysis(PROJECT_ID),
    ],
  ])("accepts the empty answer of %s", async (_name, url, send) => {
    answerWith(204);

    await expect(send(createClient())).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledWith(
      url,
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("checks the health without revealing the key", async () => {
    answerWith(200, createHealth());

    await expect(createClient().getHealth()).resolves.toEqual(createHealth());

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${BASE_URL}/health`);
    expect(init?.headers).toEqual({});
    expect(onReachability).not.toHaveBeenCalled();
  });

  it("escapes the project id", async () => {
    answerWith(200, createProject());

    await createClient().getProject("../a b");

    expect(fetchMock.mock.calls[0][0]).toBe(
      `${BASE_URL}/v1/studio/projects/..%2Fa%20b`,
    );
  });
});

describe("address of the review video", () => {
  it("contains the media token of the project, but never the key", () => {
    const url = createClient().getReviewVideoUrl("../a b", "1796457600.a+b/c=");

    expect(url).toBe(
      `${BASE_URL}/v1/studio/projects/..%2Fa%20b/review-video?token=1796457600.a%2Bb%2Fc%3D`,
    );
    expect(url).not.toContain(TEST_KEY);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("address of the cap crops", () => {
  it("contains the media token of the project, but never the key", () => {
    const client = createClient();

    const url = client.getCropSheetUrl("../a b", "event/1", "token+1");

    expect(url).toBe(
      `${BASE_URL}/v1/studio/projects/..%2Fa%20b/events/event%2F1/crop-sheet?token=token%2B1&retry=false`,
    );
    expect(
      client.getCropSheetUrl(PROJECT_ID, "event-1", "token", { retry: true }),
    ).toBe(`${PROJECT_URL}/events/event-1/crop-sheet?token=token&retry=true`);
    expect(url).not.toContain(TEST_KEY);
  });
});

describe("native crops", () => {
  const crop = { videoTimeSec: 12.5, x: 0.1, y: 0.2, w: 0.3, h: 0.4 };
  const fetchCrop = (changes = {}, signal?: AbortSignal) =>
    createClient().fetchNativeCrop(
      PROJECT_ID,
      "token+1",
      { ...crop, ...changes },
      { signal },
    );
  const answerWithImage = (headers: Record<string, string>): void => {
    fetchMock.mockResolvedValueOnce(
      new Response("image", {
        headers: { "Content-Type": "image/jpeg", ...headers },
      }),
    );
  };

  beforeEach(() => {
    onReachability.mockClear();
  });

  it("are requested with the media token instead of the key", async () => {
    answerWithImage({});

    await fetchCrop({ maxOutputSize: 2048, format: "png", quality: 90 });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      `${PROJECT_URL}/native-crop?videoTimeSec=12.5&x=0.1&y=0.2&w=0.3&h=0.4&maxOutputSize=2048&format=png&quality=90&token=token%2B1`,
    );
    expect(init).toMatchObject({ method: "GET", headers: {}, redirect: "error" });
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(TEST_KEY);
  });

  it("come with their place in the clip", async () => {
    answerWithImage({
      "X-Studio-Source-Offset-Sec": "12.483",
      "X-Studio-Period-Number": "2",
      "X-Studio-Native-Crop-Rect": "768,432,1152,864",
    });

    const result = await fetchCrop();

    expect(await result.blob.text()).toBe("image");
    expect(result).toMatchObject({
      mediaType: "image/jpeg",
      sourceOffsetSec: 12.483,
      periodNumber: 2,
      nativeCropRect: [768, 432, 1152, 864],
    });
  });

  it.each<[string, Record<string, string>]>([
    ["missing", {}],
    [
      "broken",
      {
        "X-Studio-Source-Offset-Sec": "soon",
        "X-Studio-Period-Number": " ",
        "X-Studio-Native-Crop-Rect": "768,432",
      },
    ],
  ])("do without details that are %s", async (_name, headers) => {
    answerWithImage(headers);

    expect(await fetchCrop()).toMatchObject({
      sourceOffsetSec: null,
      periodNumber: null,
      nativeCropRect: null,
    });
  });

  it("say nothing about the key when the token is refused", async () => {
    answerWith(401, { detail: "Invalid or expired media token." });

    await expect(fetchCrop()).rejects.toMatchObject({ kind: "auth" });

    expect(onReachability).not.toHaveBeenCalled();
  });

  it("have to be images", async () => {
    answerWith(200, {});

    await expect(fetchCrop()).rejects.toMatchObject({ kind: "server" });
  });

  it("can be cancelled", async () => {
    answerNever();
    const controller = new AbortController();
    const request = fetchCrop({}, controller.signal);

    controller.abort(new Error("The video plays."));

    await expect(request).rejects.toThrow("The video plays.");
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });
});

describe("studio engine failures", () => {
  it.each([
    [401, "Invalid or missing X-Internal-Api-Key.", "auth", ["auth_error"]],
    [409, "The project is being stitched.", "conflict", ["connected"]],
    [422, "The path must not be blank.", "validation", ["connected"]],
    // These do not prove that the Studio API works and accepts the key.
    [404, "Not Found", "not_found", []],
    [500, "Internal Server Error", "server", []],
    [503, "GEMINI_API_KEY is not configured.", "unavailable", []],
  ])(
    "reports HTTP %d with the message of the engine",
    async (status, detail, kind, reachability) => {
      answerWith(status, { detail });

      await expect(createClient().listProjects()).rejects.toMatchObject({
        kind,
        status,
        message: expect.stringContaining(detail),
      });

      expect(onReachability.mock.calls.flat()).toEqual(reachability);
    },
  );

  it.each([
    [[null]],
    [[{ loc: null, msg: "Field required" }]],
    [[{ loc: ["header"], msg: 42 }]],
  ])("still recognizes a refused key with the details %j", async (detail) => {
    answerWith(401, { detail });

    await expect(createClient().listProjects()).rejects.toMatchObject({
      kind: "auth",
      status: 401,
    });

    expect(onReachability).toHaveBeenCalledExactlyOnceWith("auth_error");
  });

  it("survives an error page that is no JSON", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response("<html>Bad gateway</html>", { status: 502 }),
    );

    await expect(createClient().listProjects()).rejects.toMatchObject({
      kind: "server",
      message: "The local engine answered with HTTP 502.",
    });
  });

  it("recognizes another program on the same address", async () => {
    fetchMock.mockResolvedValueOnce(new Response("<html></html>"));

    await expect(createClient().listProjects()).rejects.toMatchObject({
      kind: "server",
      message: expect.stringContaining(
        "did not answer like the Match Studio engine",
      ),
    });
  });

  it("explains a stopped service or a refused origin", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(createClient().listProjects()).rejects.toMatchObject({
      kind: "network",
      message: expect.stringContaining("STUDIO_ALLOWED_ORIGINS"),
    });

    expect(onReachability).toHaveBeenCalledExactlyOnceWith("disconnected");
  });

  it("explains a connection that breaks while the answer is read", async () => {
    const response = new Response("{}");
    vi.spyOn(response, "text").mockRejectedValueOnce(
      new TypeError("network error"),
    );
    fetchMock.mockResolvedValueOnce(response);

    await expect(createClient().listProjects()).rejects.toMatchObject({
      kind: "network",
    });
  });

  it("never puts the key into a message", async () => {
    answerWith(401, { detail: "Invalid or missing X-Internal-Api-Key." });

    await expect(createClient().listProjects()).rejects.toMatchObject({
      message: expect.not.stringContaining(TEST_KEY),
    });
  });
});

describe("studio engine time limits", () => {
  it("gives a protocol scan three minutes", async () => {
    vi.useFakeTimers();
    answerNever();
    const settled = vi.fn();
    const scan = createClient().parseProtocol(parseRequest).catch(settled);

    await vi.advanceTimersByTimeAsync(PROTOCOL_PARSE_TIMEOUT_MS - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await scan;

    expect(PROTOCOL_PARSE_TIMEOUT_MS).toBe(180000);
    expect(settled).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        kind: "timeout",
        message:
          "The local engine did not answer within 180 seconds. Try again.",
      }),
    );
    // A slow request does not mean that the connection is lost.
    expect(onReachability).not.toHaveBeenCalled();
  });

  it.each([
    [false, 30_000],
    [true, CROP_RESCAN_TIMEOUT_MS],
  ])(
    "limits a re-attribution (with a paid rescan: %s) to %d ms",
    async (rescanUnresolvedCrops, timeoutMs) => {
      vi.useFakeTimers();
      answerNever();
      const settled = vi.fn();
      const request = createClient()
        .reattribute(PROJECT_ID, {
          ...reattributeRequest,
          rescanUnresolvedCrops,
        })
        .catch(settled);

      await vi.advanceTimersByTimeAsync(timeoutMs - 1);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await request;

      expect(settled).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ kind: "timeout" }),
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(CROP_RESCAN_TIMEOUT_MS).toBe(180_000);
    },
  );

  it("aborts the request together with the caller", async () => {
    answerNever();
    const controller = new AbortController();
    const scan = createClient().parseProtocol(parseRequest, {
      signal: controller.signal,
    });

    controller.abort(new Error("Cancelled by the user."));

    await expect(scan).rejects.toThrow("Cancelled by the user.");
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(onReachability).not.toHaveBeenCalled();
  });

  it.each([401, 500])(
    "keeps the abort reason while the body of HTTP %d is read",
    async (status) => {
      const response = new Response(null, { status });
      const readBody = vi.spyOn(response, "text");
      fetchMock.mockImplementationOnce((_url, init) => {
        readBody.mockImplementationOnce(
          () =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener("abort", () =>
                reject(new DOMException("Aborted", "AbortError")),
              );
            }),
        );
        return Promise.resolve(response);
      });
      const controller = new AbortController();
      const reason = new Error("Cancelled by the user.");
      const settled = vi.fn();
      const request = createClient()
        .listProjects({ signal: controller.signal })
        .catch(settled);
      await vi.waitFor(() => expect(readBody).toHaveBeenCalled());

      controller.abort(reason);
      await request;

      expect(settled.mock.calls).toEqual([[reason]]);
      expect(settled.mock.calls[0][0]).toBe(reason);
      expect(onReachability).not.toHaveBeenCalled();
    },
  );

  it("does not send a request that is already cancelled", async () => {
    await expect(
      createClient().listProjects({ signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: "AbortError" });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("leaves no timer behind after an answer", async () => {
    vi.useFakeTimers();
    answerWith(200, []);

    await createClient().listProjects();

    expect(vi.getTimerCount()).toBe(0);
  });
});

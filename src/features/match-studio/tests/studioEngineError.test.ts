import { describe, expect, it } from "vitest";
import {
  createNetworkError,
  createResponseError,
  createTimeoutError,
  describeErrorDetail,
  type StudioEngineErrorKind,
} from "../services/studioEngineError";

describe("describeErrorDetail", () => {
  it("reads a plain message", () => {
    expect(describeErrorDetail({ detail: " Project not found. " })).toBe(
      "Project not found.",
    );
  });

  it("makes validation errors readable", () => {
    const detail = [
      {
        type: "value_error",
        loc: ["body", "periodClips", 0, "localPath"],
        msg: "Value error, the path must not be blank",
      },
      { type: "missing", loc: ["body"], msg: "Field required" },
    ];

    expect(describeErrorDetail({ detail })).toBe(
      "periodClips[0].localPath: the path must not be blank; Field required",
    );
  });

  it("shortens a long list of validation errors", () => {
    const detail = Array.from({ length: 5 }, (_, index) => ({
      loc: ["body", "events", index],
      msg: "Invalid row",
    }));

    expect(describeErrorDetail({ detail })).toBe(
      "events[0]: Invalid row; events[1]: Invalid row; events[2]: Invalid row; and 2 more",
    );
  });

  it("tolerates incomplete validation entries", () => {
    expect(describeErrorDetail({ detail: [{}] })).toBe("invalid value");
  });

  it.each([
    { detail: [null] },
    { detail: ["text"] },
    { detail: [{ loc: null, msg: "Field required" }] },
    { detail: [{ loc: ["body", null], msg: "Field required" }] },
    { detail: [{ loc: ["body"], msg: 42 }] },
    { detail: [{ loc: ["body"], msg: "Field required" }, null] },
  ])("finds no message in the malformed list %j", (body) => {
    expect(describeErrorDetail(body)).toBe("");
  });

  it.each([undefined, null, "text", {}, { detail: 42 }])(
    "finds no message in %j",
    (body) => {
      expect(describeErrorDetail(body)).toBe("");
    },
  );
});

describe("createResponseError", () => {
  it.each<[number, StudioEngineErrorKind, string]>([
    [
      401,
      "auth",
      "Failed. Open Local Engine Settings and enter the INTERNAL_API_KEY of the local service.",
    ],
    [404, "not_found", "Failed."],
    [
      409,
      "conflict",
      "Failed. If a job of this project is still running, wait for it or cancel it, then try again.",
    ],
    [422, "validation", "Failed."],
    [
      503,
      "unavailable",
      "Failed. Check the configuration of the local service, for example its GEMINI_API_KEY, and try again.",
    ],
    [500, "server", "Failed."],
  ])("explains HTTP %d", (status, kind, message) => {
    expect(createResponseError(status, { detail: "Failed" })).toMatchObject({
      name: "StudioEngineError",
      status,
      kind,
      message,
    });
  });

  it.each<[number, StudioEngineErrorKind]>([
    [401, "auth"],
    [422, "validation"],
  ])("keeps HTTP %d when the details are malformed", (status, kind) => {
    expect(createResponseError(status, { detail: [null] })).toMatchObject({
      status,
      kind,
      message: expect.stringContaining(
        `The local engine answered with HTTP ${status}.`,
      ),
    });
  });

  it("names the status when the engine sent no message", () => {
    expect(createResponseError(502, undefined).message).toBe(
      "The local engine answered with HTTP 502.",
    );
  });
});

describe("errors without an answer", () => {
  it("tells how to start the engine and which origin it must allow", () => {
    const error = createNetworkError("http://127.0.0.1:8000");

    expect(error).toMatchObject({ kind: "network", status: null });
    expect(error.message).toContain("http://127.0.0.1:8000");
    expect(error.message).toContain("tta-video-analyzer serve");
    expect(error.message).toContain(
      `STUDIO_ALLOWED_ORIGINS setting includes ${globalThis.location.origin}.`,
    );
  });

  it("tells how long it has waited", () => {
    expect(createTimeoutError(180000)).toMatchObject({
      kind: "timeout",
      message:
        "The local engine did not answer within 180 seconds. Try again.",
    });
  });
});

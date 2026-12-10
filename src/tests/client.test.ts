import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { apiClient, ApiError } from "../api/client";
import * as tokenService from "../services/tokenService";

describe("API Client", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("adds Authorization header when token is resolved via tokenService", async () => {
    vi.spyOn(tokenService, "getAuthToken").mockResolvedValue("service-token");

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true }),
    } as Response);

    await apiClient.get("test-endpoint");

    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/test-endpoint",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer service-token",
          "Content-Type": "application/json",
        }),
      }),
    );
  });

  it("uses custom explicit token if provided in options", async () => {
    const getAuthTokenSpy = vi
      .spyOn(tokenService, "getAuthToken")
      .mockResolvedValue("service-token");

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true }),
    } as Response);

    await apiClient.get("/test-endpoint", { token: "explicit-token" });

    expect(getAuthTokenSpy).not.toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/test-endpoint",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer explicit-token",
        }),
      }),
    );
  });

  it("returns empty object on 204 No Content response", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 204,
    } as Response);

    const res = await apiClient.delete("/resource/1");
    expect(res).toEqual({});
  });

  it("returns empty object on 200 OK response with empty body text", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => "",
    } as Response);

    const res = await apiClient.get("/empty-200");
    expect(res).toEqual({});
  });

  it("throws error with status property on non-ok HTTP response", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 404,
      statusText: "Not Found",
    } as Response);

    await expect(apiClient.get("/not-found")).rejects.toMatchObject({
      message: "API Request failed: 404 Not Found",
      status: 404,
    });
  });

  it("executes post, put, and delete convenience methods with correct HTTP methods and bodies", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true }),
    } as Response);

    await apiClient.post("events", { name: "goal" });
    expect(fetchSpy).toHaveBeenLastCalledWith(
      "/api/events",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ name: "goal" }),
      }),
    );

    await apiClient.put("events/1", { name: "foul" });
    expect(fetchSpy).toHaveBeenLastCalledWith(
      "/api/events/1",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ name: "foul" }),
      }),
    );

    await apiClient.delete("events/1");
    expect(fetchSpy).toHaveBeenLastCalledWith(
      "/api/events/1",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("combines external AbortSignal with timeout signal properly", async () => {
    const externalController = new AbortController();
    const abortError = new Error("Caller cancelled request");
    abortError.name = "AbortError";

    vi.spyOn(globalThis, "fetch").mockImplementation((_url, options) => {
      const signal = options?.signal as AbortSignal;
      expect(signal).toBeDefined();

      // If signal is already aborted prior to fetch execution, reject immediately
      if (signal?.aborted) {
        return Promise.reject(signal.reason);
      }

      return new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      });
    });

    const request = apiClient.get("test-signal", {
      signal: externalController.signal,
    });

    externalController.abort(abortError);

    await expect(request).rejects.toBe(abortError);
  });

  it("handles aborted request errors gracefully and throws AbortError", async () => {
    const abortError = new Error("The operation was aborted");
    abortError.name = "AbortError";

    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(abortError);

    await expect(apiClient.get("aborted-endpoint")).rejects.toThrow(
      "The operation was aborted",
    );
  });

  describe("abort warning logging", () => {
    const buildAbortError = (message = "The operation was aborted.") => {
      const error = new Error(message);
      error.name = "AbortError";
      return error;
    };

    /**
     * Mocks fetch so it never settles on its own and rejects with the given error
     * once the effective (combined) request signal is aborted.
     */
    const mockAbortableFetch = (
      toRejection: (signal: AbortSignal) => unknown,
    ) =>
      vi.spyOn(globalThis, "fetch").mockImplementation((_url, options) => {
        const signal = options?.signal as AbortSignal;
        if (signal.aborted) return Promise.reject(toRejection(signal));
        return new Promise<Response>((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(toRejection(signal)), {
            once: true,
          });
        });
      });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("does not warn when the caller aborts the request via its own AbortSignal", async () => {
      const warnSpy = vi
        .spyOn(console, "warn")
        .mockImplementation(() => undefined);
      mockAbortableFetch(() => buildAbortError());
      const externalController = new AbortController();

      const request = apiClient.get("users/me", {
        signal: externalController.signal,
      });
      externalController.abort();

      await expect(request).rejects.toMatchObject({ name: "AbortError" });
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it("does not warn when the caller signal is already aborted before the request", async () => {
      const warnSpy = vi
        .spyOn(console, "warn")
        .mockImplementation(() => undefined);
      mockAbortableFetch(() => buildAbortError());
      const externalController = new AbortController();
      externalController.abort();

      await expect(
        apiClient.get("users/me", { signal: externalController.signal }),
      ).rejects.toMatchObject({ name: "AbortError" });
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it("warns on an unexpected AbortError when no caller signal is provided", async () => {
      const warnSpy = vi
        .spyOn(console, "warn")
        .mockImplementation(() => undefined);
      vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(
        buildAbortError("Connection reset"),
      );

      await expect(apiClient.get("aborted-endpoint")).rejects.toThrow(
        "Connection reset",
      );
      expect(warnSpy).toHaveBeenCalledWith(
        "[apiClient] Request aborted for /aborted-endpoint:",
        "Connection reset",
      );
    });

    it("warns on an unexpected AbortError while the caller signal is still active", async () => {
      const warnSpy = vi
        .spyOn(console, "warn")
        .mockImplementation(() => undefined);
      vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(
        buildAbortError("Connection reset"),
      );
      const externalController = new AbortController();

      await expect(
        apiClient.get("users/me", { signal: externalController.signal }),
      ).rejects.toThrow("Connection reset");
      expect(externalController.signal.aborted).toBe(false);
      expect(warnSpy).toHaveBeenCalledWith(
        "[apiClient] Request aborted for /users/me:",
        "Connection reset",
      );
    });

    describe("request timeouts", () => {
      const TIMEOUT_MESSAGE = "API Request timeout after 15000ms";

      /**
       * Starts a request whose fetch rejects with the real `signal.reason` it receives,
       * as a browser fetch does, then fires the client timeout.
       */
      const runTimedOutRequest = async (signal?: AbortSignal) => {
        vi.useFakeTimers();
        const fetchSpy = mockAbortableFetch(
          (requestSignal) => requestSignal.reason,
        );

        const outcome = apiClient
          .get("users/me", { signal })
          .catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(0);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(15000);

        return await outcome;
      };

      const expectTimeoutWarning = (
        error: unknown,
        warnSpy: ReturnType<typeof vi.spyOn>,
      ) => {
        expect(error).toBeInstanceOf(Error);
        expect(error).toMatchObject({ name: "Error", message: TIMEOUT_MESSAGE });
        expect(warnSpy).toHaveBeenCalledTimes(1);
        expect(warnSpy).toHaveBeenCalledWith(
          "[apiClient] Request aborted for /users/me:",
          TIMEOUT_MESSAGE,
        );
      };

      it("warns with the real timeout error when no caller signal is provided", async () => {
        const warnSpy = vi
          .spyOn(console, "warn")
          .mockImplementation(() => undefined);

        const error = await runTimedOutRequest();

        expectTimeoutWarning(error, warnSpy);
      });

      it("warns with the real timeout error while the caller signal is still active", async () => {
        const warnSpy = vi
          .spyOn(console, "warn")
          .mockImplementation(() => undefined);
        const externalController = new AbortController();

        const error = await runTimedOutRequest(externalController.signal);

        expect(externalController.signal.aborted).toBe(false);
        expectTimeoutWarning(error, warnSpy);
      });

      it("warns with the real timeout error when signals are combined without AbortSignal.any", async () => {
        const warnSpy = vi
          .spyOn(console, "warn")
          .mockImplementation(() => undefined);
        const anyDescriptor = Object.getOwnPropertyDescriptor(
          AbortSignal,
          "any",
        );
        Object.defineProperty(AbortSignal, "any", {
          value: undefined,
          configurable: true,
          writable: true,
        });

        try {
          const externalController = new AbortController();

          const error = await runTimedOutRequest(externalController.signal);

          expect(externalController.signal.aborted).toBe(false);
          expectTimeoutWarning(error, warnSpy);
        } finally {
          if (anyDescriptor) {
            Object.defineProperty(AbortSignal, "any", anyDescriptor);
          }
        }
      });
    });

    it("does not warn for unrelated errors such as TypeError or ApiError", async () => {
      const warnSpy = vi
        .spyOn(console, "warn")
        .mockImplementation(() => undefined);
      const fetchSpy = vi.spyOn(globalThis, "fetch");

      fetchSpy.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      await expect(apiClient.get("users/me")).rejects.toThrow(
        "Failed to fetch",
      );

      fetchSpy.mockResolvedValueOnce({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
        text: async () => "",
      } as Response);
      await expect(apiClient.get("users/me")).rejects.toBeInstanceOf(
        ApiError,
      );

      expect(warnSpy).not.toHaveBeenCalled();
    });
  });

  it("throws ApiError containing problemDetails and detail message on RFC 7807 Problem Details response", async () => {
    const problemPayload = {
      title: "Status 409",
      status: 409,
      detail:
        "An active custom event definition with this name already exists for the sport.",
      instance: "POST /api/Sports/123/event-definitions/custom",
      traceId: "0HNOLORBPJ827:00000001",
    };

    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 409,
      statusText: "Conflict",
      text: async () => JSON.stringify(problemPayload),
    } as Response);

    const promise = apiClient.get("/test-conflict");

    await expect(promise).rejects.toThrow(
      "An active custom event definition with this name already exists for the sport.",
    );
    await expect(promise).rejects.toBeInstanceOf(ApiError);
    await expect(promise).rejects.toMatchObject({
      status: 409,
      problemDetails: problemPayload,
    });
  });

  it("uses title as error message if detail field is missing in Problem Details payload", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 400,
      statusText: "Bad Request",
      text: async () => JSON.stringify({ title: "Validation failed" }),
    } as Response);

    await expect(apiClient.get("/test-bad-request")).rejects.toThrow(
      "Validation failed",
    );
  });

  it("uses trimmed plain text with HTTP status when response is non-JSON text", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 409,
      statusText: "Conflict",
      text: async () => "  Match has already been finalized  ",
    } as Response);

    await expect(apiClient.post("/matches/1/finalize")).rejects.toMatchObject({
      message:
        "API Request failed: 409 Conflict - Match has already been finalized",
      status: 409,
    });
  });

  it("strips HTML tags and includes HTTP status when response is HTML", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 500,
      statusText: "Internal Server Error",
      text: async () => "<html><body><h1>Server Error</h1></body></html>",
    } as Response);

    await expect(apiClient.get("/server-error")).rejects.toMatchObject({
      message: "API Request failed: 500 Internal Server Error - Server Error",
      status: 500,
    });
  });

  it("uses JSON text with HTTP status when JSON yields no title or detail", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 409,
      statusText: "Conflict",
      text: async () => JSON.stringify({ code: "ALREADY_EXISTS" }),
    } as Response);

    await expect(apiClient.post("/matches/1/finalize")).rejects.toMatchObject({
      message: 'API Request failed: 409 Conflict - {"code":"ALREADY_EXISTS"}',
      status: 409,
    });
  });
});

import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useAsyncResource } from "../hooks/useAsyncResource";

type Loader = (signal: AbortSignal) => Promise<string>;

const FALLBACK = "Loading failed.";

const renderResource = (initialLoad: Loader | null) =>
  renderHook(({ load }) => useAsyncResource(load, FALLBACK), {
    initialProps: { load: initialLoad },
  });

describe("useAsyncResource", () => {
  it("loads the data", async () => {
    const { result } = renderResource(vi.fn().mockResolvedValue("first"));

    expect(result.current).toMatchObject({ data: null, isLoading: true });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current).toMatchObject({ data: "first", errorMessage: null });
  });

  it("stays idle while there is nothing to load", () => {
    const { result } = renderResource(null);

    expect(result.current).toMatchObject({
      data: null,
      errorMessage: null,
      isLoading: false,
    });
  });

  it.each([
    [new Error("No connection."), "No connection."],
    ["unknown", FALLBACK],
  ])("reports the failure %s", async (error, expected) => {
    const { result } = renderResource(vi.fn().mockRejectedValue(error));

    await waitFor(() => expect(result.current.errorMessage).toBe(expected));

    expect(result.current).toMatchObject({ data: null, isLoading: false });
  });

  it("keeps the last data while it reloads", async () => {
    const load = vi
      .fn<Loader>()
      .mockResolvedValueOnce("first")
      .mockResolvedValueOnce("second");
    const { result } = renderResource(load);
    await waitFor(() => expect(result.current.data).toBe("first"));

    act(() => result.current.reload());

    expect(result.current).toMatchObject({ data: "first", isLoading: true });
    await waitFor(() => expect(result.current.data).toBe("second"));
    expect(result.current.isLoading).toBe(false);
  });

  it("ignores the answer of a superseded request", async () => {
    const answers: ((data: string) => void)[] = [];
    const slowLoad = vi.fn<Loader>(
      () => new Promise((resolve) => answers.push(resolve)),
    );
    const { result, rerender } = renderResource(slowLoad);

    rerender({ load: vi.fn().mockResolvedValue("new") });
    await waitFor(() => expect(result.current.data).toBe("new"));
    await act(async () => answers[0]("old"));

    expect(slowLoad.mock.calls[0][0].aborted).toBe(true);
    expect(result.current.data).toBe("new");
  });

  it("shows no data of the previous loader", async () => {
    const { result, rerender } = renderResource(
      vi.fn().mockResolvedValue("first"),
    );
    await waitFor(() => expect(result.current.data).toBe("first"));

    rerender({ load: null });

    expect(result.current).toMatchObject({ data: null, isLoading: false });
  });

  it("aborts the request when the component is gone", () => {
    const load = vi.fn<Loader>(() => new Promise(() => {}));
    const { unmount } = renderResource(load);

    unmount();

    expect(load.mock.calls[0][0].aborted).toBe(true);
  });
});

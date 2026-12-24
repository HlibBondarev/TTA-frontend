import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useProtocolScanner } from "../hooks/useProtocolScanner";
import type { ProtocolParseResponse } from "../types/studioEngineTypes";
import {
  createEngineClientMock,
  createProtocol,
  createSnapshot,
  type EngineClientMock,
} from "./fixtures/studioFixtures";

const snapshot = createSnapshot();
const image = new File(["scan"], "protocol.jpg", { type: "image/jpeg" });

let client: EngineClientMock;
const onScanned = vi.fn();

const renderScanner = () =>
  renderHook(() => useProtocolScanner(client, snapshot, onScanned));

/** Keeps the scan running until the returned function answers it. */
const holdScan = () => {
  const answers: ((protocol: ProtocolParseResponse) => void)[] = [];
  client.parseProtocol.mockImplementation(
    () => new Promise((resolve) => answers.push(resolve)),
  );
  return () => act(async () => answers[0](createProtocol()));
};

const getScanSignal = (): AbortSignal | undefined =>
  client.parseProtocol.mock.calls[0][1]?.signal;

/** Chooses the image and starts a scan that does not finish yet. */
const startScan = async (
  result: ReturnType<typeof renderScanner>["result"],
) => {
  act(() => result.current.selectImage(image));
  act(() => void result.current.scan());
  await waitFor(() => expect(client.parseProtocol).toHaveBeenCalled());
};

beforeEach(() => {
  client = createEngineClientMock();
});

describe("useProtocolScanner", () => {
  it("sends the image with the match snapshot and the color hint", async () => {
    const { result } = renderScanner();
    act(() => result.current.selectImage(image));
    act(() => result.current.setHomeCapColorHint("blue"));

    await act(() => result.current.scan());

    expect(client.parseProtocol).toHaveBeenCalledExactlyOnceWith(
      {
        studioSnapshot: snapshot,
        imageBase64: `data:image/jpeg;base64,${btoa("scan")}`,
        imageMimeType: "image/jpeg",
        homeCapColorHint: "blue",
      },
      { signal: expect.any(AbortSignal) },
    );
    expect(onScanned).toHaveBeenCalledExactlyOnceWith(createProtocol());
    expect(result.current).toMatchObject({
      isScanning: false,
      errorMessage: null,
    });
  });

  it("refuses an unsuitable file and forgets the previous one", () => {
    const { result } = renderScanner();
    act(() => result.current.selectImage(image));
    expect(result.current.image?.file).toBe(image);

    act(() =>
      result.current.selectImage(
        new File(["text"], "notes.txt", { type: "text/plain" }),
      ),
    );

    expect(result.current).toMatchObject({
      image: null,
      errorMessage: "Choose a JPEG, PNG or WebP image of the protocol.",
    });
  });

  it("does nothing without an image", async () => {
    const { result } = renderScanner();

    await act(() => result.current.scan());

    expect(client.parseProtocol).not.toHaveBeenCalled();
  });

  it("shows why a scan failed and allows another one", async () => {
    client.parseProtocol.mockRejectedValueOnce(new Error("Unusable image."));
    const { result } = renderScanner();
    act(() => result.current.selectImage(image));

    await act(() => result.current.scan());
    expect(result.current).toMatchObject({
      isScanning: false,
      errorMessage: "Unusable image.",
    });
    await act(() => result.current.scan());

    expect(result.current.errorMessage).toBeNull();
    expect(onScanned).toHaveBeenCalledTimes(1);
  });

  it("runs only one paid scan at a time", async () => {
    const answer = holdScan();
    const { result } = renderScanner();
    await startScan(result);
    expect(result.current.isScanning).toBe(true);

    await act(() => result.current.scan());
    await answer();

    expect(client.parseProtocol).toHaveBeenCalledTimes(1);
    expect(result.current.isScanning).toBe(false);
  });

  it("aborts a cancelled scan and ignores its late answer", async () => {
    const answer = holdScan();
    const { result } = renderScanner();
    await startScan(result);

    act(() => result.current.cancelScan());

    expect(getScanSignal()?.aborted).toBe(true);
    expect(result.current).toMatchObject({
      isScanning: false,
      isCancelled: true,
      errorMessage: null,
    });
    await answer();
    expect(onScanned).not.toHaveBeenCalled();
  });

  it("shows no error when the cancelled request fails", async () => {
    client.parseProtocol.mockImplementation(
      (_request, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () =>
            reject(new Error("Aborted")),
          );
        }),
    );
    const { result } = renderScanner();
    await startScan(result);

    await act(async () => result.current.cancelScan());

    expect(result.current).toMatchObject({
      isCancelled: true,
      errorMessage: null,
    });
  });

  it("aborts the scan when the project is closed", async () => {
    holdScan();
    const { result, unmount } = renderScanner();
    await startScan(result);

    unmount();

    expect(getScanSignal()?.aborted).toBe(true);
  });
});

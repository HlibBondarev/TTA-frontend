import { useCallback, useEffect, useRef, useState } from "react";
import { getErrorMessage } from "../../tournaments/utils/tournamentHelpers";
import type { StudioEngineClient } from "../services/studioEngineClient";
import type {
  CapColor,
  ProtocolParseResponse,
  StudioSnapshot,
} from "../types/studioEngineTypes";
import {
  checkProtocolImage,
  readFileAsDataUrl,
  type ProtocolImageFile,
} from "../utils/protocolImageUtils";

const SCAN_ERROR = "The paper protocol could not be scanned.";

export interface UseProtocolScannerResult {
  image: ProtocolImageFile | null;
  homeCapColorHint: CapColor | null;
  isScanning: boolean;
  errorMessage: string | null;
  /** Whether the last scan was stopped by the user. */
  isCancelled: boolean;
  selectImage: (file: File) => void;
  setHomeCapColorHint: (color: CapColor | null) => void;
  scan: () => Promise<void>;
  cancelScan: () => void;
}

/**
 * Sends a photo of the paper protocol to the engine. A scan is a paid Gemini request, so only one
 * runs at a time, and it is aborted when the user cancels it or leaves the project.
 *
 * @param client - Client of the local engine.
 * @param snapshot - Match data the engine checks the protocol against.
 * @param onScanned - Receives the protocol of a finished scan.
 */
export function useProtocolScanner(
  client: StudioEngineClient,
  snapshot: StudioSnapshot,
  onScanned: (protocol: ProtocolParseResponse) => void,
): UseProtocolScannerResult {
  const [image, setImage] = useState<ProtocolImageFile | null>(null);
  const [homeCapColorHint, setHomeCapColorHint] = useState<CapColor | null>(
    null,
  );
  const [isScanning, setIsScanning] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isCancelled, setIsCancelled] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);

  const abortScan = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
  }, []);
  useEffect(() => abortScan, [abortScan]);

  const selectImage = (file: File) => {
    const result = checkProtocolImage(file);
    setIsCancelled(false);
    if ("error" in result) {
      setImage(null);
      setErrorMessage(result.error);
    } else {
      setImage(result.image);
      setErrorMessage(null);
    }
  };

  const scan = async () => {
    if (!image || controllerRef.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    controllerRef.current = controller;
    setIsScanning(true);
    setIsCancelled(false);
    setErrorMessage(null);
    try {
      const protocol = await client.parseProtocol(
        {
          studioSnapshot: snapshot,
          imageBase64: await readFileAsDataUrl(image.file),
          imageMimeType: image.mimeType,
          homeCapColorHint,
        },
        { signal },
      );
      if (!signal.aborted) onScanned(protocol);
    } catch (err) {
      if (!signal.aborted) setErrorMessage(getErrorMessage(err, SCAN_ERROR));
    }
    // After an abort the state belongs to the user's next choice, or to nobody.
    if (signal.aborted) return;
    controllerRef.current = null;
    setIsScanning(false);
  };

  const cancelScan = () => {
    abortScan();
    setIsScanning(false);
    setIsCancelled(true);
  };

  return {
    image,
    homeCapColorHint,
    isScanning,
    errorMessage,
    isCancelled,
    selectImage,
    setHomeCapColorHint,
    scan,
    cancelScan,
  };
}

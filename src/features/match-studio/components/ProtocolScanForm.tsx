import React, { useRef } from "react";
import type { UseProtocolScannerResult } from "../hooks/useProtocolScanner";
import type { CapColor } from "../types/studioEngineTypes";
import {
  formatMebibytes,
  PROTOCOL_IMAGE_ACCEPT,
} from "../utils/protocolImageUtils";
import { StudioButton, StudioNotice } from "./StudioControls";
import { CapColorHintSelect } from "./CapColorHintSelect";

export interface ProtocolScanFormProps {
  scanner: UseProtocolScannerResult;
  onScan: () => void;
}

/** Chooses a photo of the paper protocol and sends it to Gemini through the local engine. */
export const ProtocolScanForm: React.FC<ProtocolScanFormProps> = ({
  scanner,
  onScan,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { image, isScanning } = scanner;

  const selectFirstFile = (files: FileList | null) => {
    const file = files?.[0];
    if (file) scanner.selectImage(file);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-end gap-3">
        <input
          ref={fileInputRef}
          hidden
          type="file"
          accept={PROTOCOL_IMAGE_ACCEPT}
          aria-label="Protocol image file"
          onChange={(event) => {
            selectFirstFile(event.target.files);
            event.target.value = "";
          }}
        />
        <button
          type="button"
          disabled={isScanning}
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            if (!isScanning) selectFirstFile(event.dataTransfer.files);
          }}
          className="flex-1 rounded-xl border border-dashed border-gray-600 bg-gray-950 px-4 py-3 text-xs text-gray-300 enabled:cursor-pointer enabled:hover:border-amber-500 disabled:opacity-50"
        >
          {image
            ? `${image.file.name} (${formatMebibytes(image.file.size)})`
            : "Choose or drop a photo of the protocol (JPEG, PNG or WebP, up to 15 MiB)"}
        </button>
        <div className="w-40">
          <CapColorHintSelect
            value={scanner.homeCapColorHint}
            disabled={isScanning}
            onChange={(color: CapColor | null) =>
              scanner.setHomeCapColorHint(color)
            }
          />
        </div>
        {isScanning ? (
          <StudioButton variant="danger" onClick={scanner.cancelScan}>
            Cancel Scan
          </StudioButton>
        ) : (
          <StudioButton variant="primary" disabled={!image} onClick={onScan}>
            Scan Paper Protocol
          </StudioButton>
        )}
      </div>
      {isScanning && (
        <StudioNotice tone="info">
          Gemini is reading the protocol. This can take up to 3 minutes.
        </StudioNotice>
      )}
      {scanner.isCancelled && (
        <StudioNotice tone="warning">The scan was cancelled.</StudioNotice>
      )}
      {scanner.errorMessage && (
        <StudioNotice tone="error">{scanner.errorMessage}</StudioNotice>
      )}
    </div>
  );
};

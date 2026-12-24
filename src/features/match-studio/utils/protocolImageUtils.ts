import type { ProtocolImageMimeType } from "../types/studioEngineTypes";

const BYTES_PER_MIB = 1024 * 1024;
const MAX_IMAGE_MIB = 15;
export const MAX_PROTOCOL_IMAGE_BYTES = MAX_IMAGE_MIB * BYTES_PER_MIB;

const IMAGE_TYPES: readonly ProtocolImageMimeType[] = [
  "image/jpeg",
  "image/png",
  "image/webp",
];
/** Value for the `accept` attribute of the file input. */
export const PROTOCOL_IMAGE_ACCEPT = IMAGE_TYPES.join(",");

const isImageType = (type: string): type is ProtocolImageMimeType =>
  (IMAGE_TYPES as readonly string[]).includes(type);

/** A scan that passed the checks of the engine that do not need the image content. */
export interface ProtocolImageFile {
  file: File;
  mimeType: ProtocolImageMimeType;
}

/** Checks type and size like the engine does, before anything is uploaded. */
export const checkProtocolImage = (
  file: File,
): { image: ProtocolImageFile } | { error: string } => {
  const { type: mimeType, size } = file;
  if (!isImageType(mimeType)) {
    return { error: "Choose a JPEG, PNG or WebP image of the protocol." };
  }
  if (size === 0) return { error: "The chosen image file is empty." };
  if (size > MAX_PROTOCOL_IMAGE_BYTES) {
    return {
      error: `The image is ${formatMebibytes(size)}; the limit is ${MAX_IMAGE_MIB} MiB.`,
    };
  }
  return { image: { file, mimeType } };
};

export const formatMebibytes = (bytes: number): string =>
  `${(bytes / BYTES_PER_MIB).toFixed(1)} MiB`;

/** Reads a file as a `data:` URI, which the engine accepts as the image of a scan. */
export const readFileAsDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const { result } = reader;
      if (typeof result === "string") {
        resolve(result);
      } else {
        reject(new Error("The image file cannot be read. Choose it again."));
      }
    };
    reader.readAsDataURL(file);
  });

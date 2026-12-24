import { describe, expect, it, vi } from "vitest";
import {
  checkProtocolImage,
  MAX_PROTOCOL_IMAGE_BYTES,
  PROTOCOL_IMAGE_ACCEPT,
  readFileAsDataUrl,
} from "../utils/protocolImageUtils";

const createImage = (type: string, content = "scan"): File =>
  new File([content], "protocol.png", { type });

const createImageOfSize = (size: number): File => {
  const file = createImage("image/png");
  Object.defineProperty(file, "size", { value: size });
  return file;
};

describe("checkProtocolImage", () => {
  it.each(PROTOCOL_IMAGE_ACCEPT.split(","))("accepts %s", (type) => {
    const file = createImage(type);

    expect(checkProtocolImage(file)).toEqual({
      image: { file, mimeType: type },
    });
  });

  it.each(["application/pdf", "image/heic", ""])(
    "rejects a file of type %j",
    (type) => {
      expect(checkProtocolImage(createImage(type))).toEqual({
        error: "Choose a JPEG, PNG or WebP image of the protocol.",
      });
    },
  );

  it("rejects an empty file", () => {
    expect(checkProtocolImage(createImage("image/png", ""))).toEqual({
      error: "The chosen image file is empty.",
    });
  });

  it("accepts exactly 15 MiB and nothing above", () => {
    expect(checkProtocolImage(createImageOfSize(15 * 1024 * 1024))).toHaveProperty(
      "image",
    );
    expect(
      checkProtocolImage(createImageOfSize(MAX_PROTOCOL_IMAGE_BYTES * 2)),
    ).toEqual({ error: "The image is 30.0 MiB; the limit is 15 MiB." });
  });
});

describe("readFileAsDataUrl", () => {
  it("encodes the file as a data URI", async () => {
    await expect(readFileAsDataUrl(createImage("image/png"))).resolves.toBe(
      `data:image/png;base64,${btoa("scan")}`,
    );
  });

  it("explains an unreadable file", async () => {
    const readSpy = vi
      .spyOn(FileReader.prototype, "readAsDataURL")
      .mockImplementation(function failReading(this: FileReader) {
        this.onloadend?.(new ProgressEvent("loadend") as never);
      });

    await expect(readFileAsDataUrl(createImage("image/png"))).rejects.toThrow(
      "The image file cannot be read. Choose it again.",
    );
    readSpy.mockRestore();
  });
});

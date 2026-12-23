import { describe, expect, it } from "vitest";
import {
  cleanLocalPath,
  getFileName,
  getFolderPath,
  joinClipPath,
  stripPathQuotes,
} from "../utils/clipPathUtils";

const FOLDER = String.raw`D:\Matches\Final`;
const CLIP = String.raw`D:\Matches\Final\P1.MOV`;

describe("stripPathQuotes", () => {
  it.each([
    [`"${CLIP}"`, CLIP],
    [`  "${CLIP}"  `, CLIP],
    [CLIP, CLIP],
    ['""', ""],
    // An unfinished input stays as typed, including its spaces.
    [`"${CLIP}`, `"${CLIP}`],
    ['"', '"'],
    [`${FOLDER} `, `${FOLDER} `],
  ])("turns %j into %j", (value, expected) => {
    expect(stripPathQuotes(value)).toBe(expected);
  });
});

describe("cleanLocalPath", () => {
  it.each([
    [`"${CLIP}"`, CLIP],
    [`"${CLIP}`, CLIP],
    [`${CLIP}"`, CLIP],
    [` ${CLIP} `, CLIP],
    ['"', ""],
    ["", ""],
  ])("turns %j into %j", (value, expected) => {
    expect(cleanLocalPath(value)).toBe(expected);
  });
});

describe("joinClipPath", () => {
  it.each([
    [FOLDER, CLIP],
    [`"${FOLDER}"`, CLIP],
    [`${FOLDER}\\`, CLIP],
    ["D:/Matches/Final", "D:/Matches/Final/P1.MOV"],
    ["/home/coach/", "/home/coach/P1.MOV"],
    ["Final", String.raw`Final\P1.MOV`],
    ["D:\\", String.raw`D:\P1.MOV`],
  ])("joins %j with the file name", (folder, expected) => {
    expect(joinClipPath(folder, "P1.MOV")).toBe(expected);
  });
});

describe("getFileName", () => {
  it.each([
    [CLIP, "P1.MOV"],
    ["/home/coach/P1.MOV", "P1.MOV"],
    ["P1.MOV", "P1.MOV"],
    ["", ""],
  ])("finds the file name of %j", (path, expected) => {
    expect(getFileName(path)).toBe(expected);
  });
});

describe("getFolderPath", () => {
  it.each([
    [CLIP, FOLDER],
    ["/home/coach/P1.MOV", "/home/coach"],
    [String.raw`D:\P1.MOV`, "D:\\"],
    ["/P1.MOV", "/"],
    ["P1.MOV", ""],
    ["", ""],
  ])("finds the folder of %j", (path, expected) => {
    expect(getFolderPath(path)).toBe(expected);
  });
});

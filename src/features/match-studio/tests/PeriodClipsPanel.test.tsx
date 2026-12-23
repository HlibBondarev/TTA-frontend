import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { PeriodClipsPanel } from "../components/PeriodClipsPanel";
import type { StudioPeriodClip } from "../types/studioEngineTypes";
import { createClip, createProbe } from "./fixtures/studioFixtures";
import {
  changeField,
  chooseFiles,
  clickButton,
} from "./fixtures/studioInteractions";

const FOLDER_LABEL = "Match Folder Path (optional)";
const onChange = vi.fn();

const Harness = ({ initialClips }: { initialClips: StudioPeriodClip[] }) => {
  const [clips, setClips] = useState(initialClips);
  return (
    <PeriodClipsPanel
      clips={clips}
      periodsCount={2}
      isLocked={false}
      onChange={(next) => {
        onChange(next);
        setClips(next);
      }}
    />
  );
};

const renderPanel = (initialClips: StudioPeriodClip[] = []) =>
  render(<Harness initialClips={initialClips} />);

const getPeriod = (periodNumber: number) =>
  within(screen.getByRole("region", { name: `Period ${periodNumber}` }));

const getPaths = (): string[] =>
  screen
    .getAllByRole<HTMLInputElement>("textbox", { name: /^Path of period/ })
    .map((input) => input.value);

const createVideo = (name: string): File =>
  new File(["video"], name, { type: "video/quicktime" });

describe("PeriodClipsPanel", () => {
  it("has a section for every period", () => {
    renderPanel([createClip(1, 0)]);

    expect(getPeriod(1).getByLabelText("Path of period 1, part 1")).toHaveValue(
      String.raw`D:\Matches\P1-1.MOV`,
    );
    expect(getPeriod(2).getByText("No clips yet.")).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Period 3" }),
    ).not.toBeInTheDocument();
  });

  it("shows the file name and the measured video", () => {
    renderPanel([createClip(1, 0, { probe: createProbe() }), createClip(2, 0)]);

    expect(
      screen.getByText(
        "P1-1.MOV · 3840×2160 · 59.94 fps · 9:05 · hevc · audio",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("P2-1.MOV")).toBeInTheDocument();
  });

  it("accepts a path copied from the Windows Explorer", () => {
    renderPanel();

    fireEvent.click(getPeriod(2).getByRole("button", { name: "Add Path" }));
    changeField("Path of period 2, part 1", String.raw`"D:\Matches\P2.MOV"`);

    expect(getPaths()).toEqual([String.raw`D:\Matches\P2.MOV`]);
    expect(onChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ periodNumber: 2, orderInPeriod: 0 }),
    ]);
  });

  it("cleans a typed path when the field is left", () => {
    renderPanel([createClip(1, 0)]);
    const input = screen.getByLabelText("Path of period 1, part 1");

    changeField("Path of period 1, part 1", String.raw`"D:\Matches\New.MOV `);
    fireEvent.blur(input);

    expect(input).toHaveValue(String.raw`D:\Matches\New.MOV`);
  });

  it("reorders and deletes the parts of a period", () => {
    renderPanel([createClip(1, 0), createClip(1, 1), createClip(1, 2)]);
    expect(
      screen.getByRole("button", { name: "Move period 1, part 1 up" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Move period 1, part 3 down" }),
    ).toBeDisabled();

    clickButton("Move period 1, part 1 down");
    expect(getPaths()).toEqual([
      String.raw`D:\Matches\P1-2.MOV`,
      String.raw`D:\Matches\P1-1.MOV`,
      String.raw`D:\Matches\P1-3.MOV`,
    ]);
    clickButton("Move period 1, part 3 up");
    clickButton("Delete period 1, part 1");

    expect(getPaths()).toEqual([
      String.raw`D:\Matches\P1-3.MOV`,
      String.raw`D:\Matches\P1-1.MOV`,
    ]);
  });

  it("asks for the match folder before files can be chosen", () => {
    const openPicker = vi.spyOn(HTMLInputElement.prototype, "click");
    renderPanel();

    fireEvent.click(
      getPeriod(1).getByRole("button", { name: "Choose Files…" }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter the Match Folder Path first",
    );
    expect(screen.getByLabelText(FOLDER_LABEL)).toHaveFocus();
    expect(openPicker).not.toHaveBeenCalled();

    changeField(FOLDER_LABEL, String.raw`"D:\Matches"`);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(
      getPeriod(1).getByRole("button", { name: "Choose Files…" }),
    );

    expect(openPicker).toHaveBeenCalledTimes(1);
    openPicker.mockRestore();
  });

  it("joins the folder with the names of the chosen files in natural order", () => {
    renderPanel();
    changeField(FOLDER_LABEL, String.raw`D:\Matches`);

    chooseFiles("Video files of period 1", [
      createVideo("P10.MOV"),
      createVideo("P2.MOV"),
    ]);

    expect(getPaths()).toEqual([
      String.raw`D:\Matches\P2.MOV`,
      String.raw`D:\Matches\P10.MOV`,
    ]);
  });

  it("changes nothing when no file is chosen", () => {
    renderPanel();

    chooseFiles("Video files of period 1", []);

    expect(onChange).not.toHaveBeenCalled();
  });

  it("starts with the folder of the saved clips", () => {
    renderPanel([createClip(1, 0)]);

    const folder = screen.getByLabelText(FOLDER_LABEL);
    expect(folder).toHaveValue(String.raw`D:\Matches`);
    changeField(FOLDER_LABEL, String.raw` E:\Final `);
    fireEvent.blur(folder);

    expect(folder).toHaveValue(String.raw`E:\Final`);
  });

  it("cannot be edited while the clips are being stitched", () => {
    render(
      <PeriodClipsPanel
        clips={[createClip(1, 0)]}
        periodsCount={1}
        isLocked
        onChange={onChange}
      />,
    );

    expect(
      screen.getByText(
        "The clips cannot be changed while they are being stitched.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Path of period 1, part 1")).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Delete period 1, part 1" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add Path" })).toBeDisabled();
  });
});

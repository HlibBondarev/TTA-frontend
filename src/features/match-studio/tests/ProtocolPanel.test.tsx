import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProtocolPanel } from "../components/ProtocolPanel";
import { StudioConfirmProvider } from "../components/StudioConfirmProvider";
import { useProtocolScanner } from "../hooks/useProtocolScanner";
import type {
  ProtocolEventCells,
  ProtocolParseResponse,
} from "../types/studioEngineTypes";
import {
  createEngineClientMock,
  createProtocol,
  createSnapshot,
  getLineupId,
  PROTOCOL_ROWS,
  type EngineClientMock,
} from "./fixtures/studioFixtures";
import {
  changeField,
  chooseFiles,
  clickButton,
  clickButtonAndSettle,
} from "./fixtures/studioInteractions";

const snapshot = createSnapshot();
const image = new File(["scan"], "protocol.png", { type: "image/png" });

let client: EngineClientMock;
let currentProtocol: ProtocolParseResponse | null;

const Harness = ({ initial }: { initial: ProtocolParseResponse | null }) => {
  const [protocol, setProtocol] = useState(initial);
  const change = (next: ProtocolParseResponse | null) => {
    currentProtocol = next;
    setProtocol(next);
  };
  const scanner = useProtocolScanner(client, snapshot, change);
  return (
    <StudioConfirmProvider>
      <ProtocolPanel
        protocol={protocol}
        snapshot={snapshot}
        scanner={scanner}
        onChange={change}
      />
    </StudioConfirmProvider>
  );
};

const renderPanel = (initial: ProtocolParseResponse | null = null) => {
  currentProtocol = initial;
  render(<Harness initial={initial} />);
};

const createChangedProtocol = (
  changes: Record<number, Partial<ProtocolEventCells>>,
): ProtocolParseResponse => {
  const rows = PROTOCOL_ROWS.map((row, index) => ({
    ...row,
    ...changes[index],
  }));
  return createProtocol({ events: rows as ProtocolParseResponse["events"] });
};

const getRow = (rowIndex: number) => currentProtocol?.events[rowIndex];

/** Looks for the row header: the name of a whole row with its selects is slow to compute. */
const getTableRow = (rowIndex: number) =>
  screen.getByRole("rowheader", { name: String(rowIndex) }).closest("tr");

const countErrors = () => currentProtocol?.validation.errorCount;

/** Keeps the scan running until the returned function answers it. */
const holdScan = () => {
  const answers: ((protocol: ProtocolParseResponse) => void)[] = [];
  client.parseProtocol.mockImplementation(
    () => new Promise((resolve) => answers.push(resolve)),
  );
  return () => act(async () => answers[0](createProtocol()));
};

const scrollIntoView = vi.fn();

beforeEach(() => {
  client = createEngineClientMock();
  // JSDOM has no layout and therefore no scrolling.
  Element.prototype.scrollIntoView = scrollIntoView;
});

describe("ProtocolPanel: scan", () => {
  it("scans a chosen image and shows the result with its cost", async () => {
    renderPanel();
    expect(screen.getByText(/No protocol yet/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Scan Paper Protocol" }),
    ).toBeDisabled();

    chooseFiles("Protocol image file", [image]);
    changeField("Home cap color", "blue");
    await clickButtonAndSettle("Scan Paper Protocol");
    await screen.findByText("Score summary (РЕЗУЛЬТАТ)");

    expect(client.parseProtocol).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ homeCapColorHint: "blue" }),
      expect.anything(),
    );
    expect(
      screen.getByText("Scan: gemini-test · 12,345 tokens · about $0.0123"),
    ).toBeInTheDocument();
  });

  it("accepts an image that is dropped on the field", () => {
    renderPanel();
    const dropZone = screen.getByRole("button", { name: /Choose or drop/ });

    expect(fireEvent.dragOver(dropZone)).toBe(false);
    fireEvent.drop(dropZone, { dataTransfer: { files: [image] } });

    expect(
      screen.getByRole("button", { name: /^protocol.png/ }),
    ).toBeInTheDocument();
  });

  it("opens the file dialog of the browser", () => {
    const openPicker = vi.spyOn(HTMLInputElement.prototype, "click");
    renderPanel();

    clickButton(/Choose or drop/);

    expect(openPicker).toHaveBeenCalledTimes(1);
    openPicker.mockRestore();
  });

  it("refuses a file that is no image", () => {
    renderPanel();

    chooseFiles("Protocol image file", [
      new File(["%PDF"], "protocol.pdf", { type: "application/pdf" }),
    ]);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Choose a JPEG, PNG or WebP image of the protocol.",
    );
  });

  it("can be cancelled while Gemini reads the sheet", async () => {
    const answer = holdScan();
    renderPanel();
    chooseFiles("Protocol image file", [image]);
    await clickButtonAndSettle("Scan Paper Protocol");
    expect(
      screen.getByText(/Gemini is reading the protocol/),
    ).toBeInTheDocument();
    await waitFor(() => expect(client.parseProtocol).toHaveBeenCalled());

    clickButton("Cancel Scan");
    expect(screen.getByText("The scan was cancelled.")).toBeInTheDocument();
    await answer();

    expect(currentProtocol).toBeNull();
  });

  it("ignores a file that is dropped during a scan", async () => {
    holdScan();
    renderPanel();
    chooseFiles("Protocol image file", [image]);
    await clickButtonAndSettle("Scan Paper Protocol");

    fireEvent.drop(screen.getByRole("button", { name: /^protocol.png/ }), {
      dataTransfer: {
        files: [new File(["scan"], "other.png", { type: "image/png" })],
      },
    });

    expect(
      screen.getByRole("button", { name: /^protocol.png/ }),
    ).toBeInTheDocument();
  });

  it("shows why a scan failed", async () => {
    client.parseProtocol.mockRejectedValue(new Error("Unusable image."));
    renderPanel();
    chooseFiles("Protocol image file", [image]);

    await clickButtonAndSettle("Scan Paper Protocol");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unusable image.",
    );
  });

  it("asks before a new scan replaces the corrected protocol", async () => {
    renderPanel(createProtocol());
    chooseFiles("Protocol image file", [image]);

    clickButton("Scan Paper Protocol");
    expect(
      screen.getByRole("dialog", { name: "Replace Protocol" }),
    ).toBeInTheDocument();
    clickButton("Cancel");
    expect(client.parseProtocol).not.toHaveBeenCalled();

    clickButton("Scan Paper Protocol");
    holdScan();
    await clickButtonAndSettle("Scan Again");

    expect(await screen.findByText(/Gemini is reading/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear Protocol" })).toBeDisabled();
  });

  it("locks the corrections that a running scan would replace", async () => {
    const answer = holdScan();
    renderPanel(
      createProtocol({
        capColorMapping: {
          homeCapColor: "white",
          guestCapColor: "blue",
          source: "default_home_white",
          confidence: 0,
        },
        events: createChangedProtocol({
          3: { actionCode: "UNKNOWN", runningScore: null },
        }).events,
      }),
    );
    const getCorrections = () => [
      ...["Confirm Colors", "Swap White / Blue", "Add Row"].map((name) =>
        screen.getByRole("button", { name }),
      ),
      ...within(screen.getByRole("table", { name: /Chronological/ }))
        .getAllByRole("button"),
      ...["Period", "Clock", "Cap color", "Cap number", "Action"].map((name) =>
        screen.getByLabelText(`${name} of row 0`),
      ),
      screen.getByLabelText("Running score of row 0"),
      screen.getByRole("button", { name: "Apply НР to row 3" }),
    ];
    for (const control of getCorrections()) expect(control).toBeEnabled();
    chooseFiles("Protocol image file", [image]);
    clickButton("Scan Paper Protocol");
    await clickButtonAndSettle("Scan Again");
    await waitFor(() => expect(client.parseProtocol).toHaveBeenCalled());

    for (const control of getCorrections()) expect(control).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Clock Order/ })).toBeEnabled();
    await answer();

    expect(screen.getByLabelText("Clock of row 0")).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Swap White / Blue" }),
    ).toBeEnabled();
  });

  it("clears the protocol only after a confirmation", () => {
    renderPanel(createProtocol());

    clickButton("Clear Protocol");
    const dialog = screen.getByRole("dialog", { name: "Clear Protocol" });
    expect(currentProtocol).not.toBeNull();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Clear Protocol" }),
    );

    expect(currentProtocol).toBeNull();
    expect(screen.getByText(/No protocol yet/)).toBeInTheDocument();
  });
});

describe("ProtocolPanel: verification", () => {
  it("shows the result table of the sheet", () => {
    renderPanel(createProtocol());

    const table = within(
      screen.getByRole("table", { name: "Score summary (РЕЗУЛЬТАТ)" }),
    );
    const white = table.getByRole("row", { name: /White · Lions/ });
    const blue = table.getByRole("row", { name: /Blue · Sharks/ });

    expect(white).toHaveTextContent("White · Lions11–2–");
    expect(blue).toHaveTextContent("Blue · Sharks10–12");
  });

  it("asks to check colors that are only assumed", () => {
    const protocol = createProtocol({
      capColorMapping: {
        homeCapColor: "white",
        guestCapColor: "blue",
        source: "default_home_white",
        confidence: 0,
      },
    });
    renderPanel(protocol);
    expect(
      screen.getByText(/Only assumed: please check it/),
    ).toBeInTheDocument();
    expect(screen.getByText("0 error(s), 1 warning(s)")).toBeInTheDocument();

    clickButton("Confirm Colors");

    expect(screen.getByText(/Confirmed by you/)).toBeInTheDocument();
    expect(screen.getByText("0 error(s), 0 warning(s)")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Confirm Colors" }),
    ).not.toBeInTheDocument();
  });

  it("swaps the cap colors without another scan", () => {
    renderPanel(createProtocol());

    clickButton("Swap White / Blue");

    expect(screen.getByText("White: Sharks · Blue: Lions")).toBeInTheDocument();
    expect(getRow(0)).toMatchObject({
      teamSide: "guest",
      matchLineupId: getLineupId("guest", 2),
    });
    expect(getTableRow(0)).toHaveTextContent("Finn Player2");
    expect(client.parseProtocol).not.toHaveBeenCalled();
  });

  it("filters the issues by a checksum", () => {
    renderPanel(
      createChangedProtocol({ 1: { clock: "7:30" }, 5: { capNumber: 9 } }),
    );
    const issues = within(
      screen.getByRole("region", { name: "Protocol issues" }),
    );
    expect(issues.getAllByRole("listitem")).toHaveLength(2);

    clickButton(/^Clock Order/);
    expect(issues.getAllByRole("listitem")).toHaveLength(1);
    expect(issues.getByRole("listitem")).toHaveTextContent(
      "Row 1: clock 7:30 breaks the countdown",
    );

    clickButton(/^Player Goals/);
    expect(issues.getByText("No issues here.")).toBeInTheDocument();
    clickButton(/^Player Goals/);
    expect(issues.getAllByRole("listitem")).toHaveLength(2);
  });

  it("leads from an issue to its row until the row is corrected", () => {
    renderPanel(createChangedProtocol({ 1: { clock: "7:30" } }));
    expect(getTableRow(1)).not.toHaveClass("bg-amber-900/50");

    clickButton(/Row 1: clock 7:30/);
    expect(getTableRow(1)).toHaveClass("bg-amber-900/50");
    expect(getTableRow(2)).not.toHaveClass("bg-amber-900/50");
    expect(scrollIntoView.mock.contexts).toEqual([getTableRow(1)]);

    changeField("Clock of row 1", "5:42");

    expect(countErrors()).toBe(0);
    expect(getTableRow(1)).not.toHaveClass("bg-amber-900/50");
  });

  it("shows an issue without a row as plain text", () => {
    const protocol = createProtocol();
    protocol.scoreSummary.white.totalGoals = 9;
    renderPanel(createProtocol({ scoreSummary: protocol.scoreSummary }));

    expect(
      screen.getByText(/the result table says 9/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /the result table says 9/ }),
    ).not.toBeInTheDocument();
  });

  it("announces roster fouls that the video analysis will search for", () => {
    const { rosters } = createProtocol();
    const { players } = rosters.white;
    players[2].foulMarks = ["X"];
    players.push({ ...players[2], capNumber: 9 });
    renderPanel(createProtocol({ rosters }));

    const banner = screen.getByRole("region", {
      name: "Roster fouls without a timeline row",
    });

    expect(banner).toHaveTextContent("The video analysis will search for them.");
    expect(banner).toHaveTextContent(
      "White #5: 1 foul mark(s) of the roster have no timeline row (timeline none, roster 1 X). Leo Player5.",
    );
    expect(banner).toHaveTextContent(
      /White #9: 1 foul mark\(s\) of the roster have no timeline row \(timeline none, roster 1 X\)\.$/,
    );
  });
});

describe("ProtocolPanel: editing", () => {
  it.each<[string, string, Partial<ProtocolEventCells>]>([
    ["Period of row 1", "2", { periodNumber: 2 }],
    ["Clock of row 1", "5:40", { clock: "5:40" }],
    ["Clock of row 1", "", { clock: null }],
    ["Cap color of row 1", "white", { capColor: "white" }],
    ["Cap color of row 1", "", { capColor: null }],
    ["Cap number of row 1", "12", { capNumber: 12 }],
    ["Cap number of row 1", "", { capNumber: null }],
    ["Action of row 1", "ЧК", { actionCode: "ЧК" }],
    ["Running score of row 1", "2-0", { runningScore: "2-0" }],
  ])("changes %s to %j", (label, value, expected) => {
    renderPanel(createProtocol());

    changeField(label, value);

    expect(getRow(1)).toMatchObject(expected);
  });

  it("clears a running score", () => {
    renderPanel(createProtocol());

    changeField("Running score of row 0", "");

    expect(getRow(0)?.runningScore).toBeNull();
    expect(getTableRow(0)).toHaveTextContent("missing running score");
  });

  it("offers the shootout and keeps an impossible period visible", () => {
    renderPanel(createChangedProtocol({ 7: { periodNumber: 9 } }));

    const options = within(screen.getByLabelText("Period of row 7"))
      .getAllByRole("option")
      .map(({ textContent }) => textContent);

    expect(options).toEqual(["1", "2", "3 (shootout)", "9"]);
  });

  it("names the player of a cap or warns that nobody wears it", () => {
    renderPanel(createProtocol());
    expect(getTableRow(1)).toHaveTextContent("Finn Player3");
    expect(getTableRow(4)).toHaveTextContent("Team");
    expect(screen.getByLabelText("Cap number of row 4")).toBeDisabled();

    changeField("Cap number of row 1", "12");
    expect(getTableRow(1)).toHaveTextContent("Not in the lineup");
    expect(getTableRow(1)).toHaveTextContent("cap not in lineup");
    changeField("Cap number of row 1", "");

    expect(getTableRow(1)).toHaveTextContent("cap number missing");
  });

  it("applies a suggested action with one click", () => {
    renderPanel(
      createChangedProtocol({
        3: { actionCode: "UNKNOWN", runningScore: null },
      }),
    );

    clickButton("Apply НР to row 3");

    expect(getRow(3)).toMatchObject({
      actionCode: "НР",
      suggestedActionCode: null,
    });
    expect(
      screen.queryByRole("button", { name: /^Apply/ }),
    ).not.toBeInTheDocument();
  });

  it("inserts, appends and deletes rows", () => {
    renderPanel(createProtocol());

    clickButton("Insert a row below row 0");
    expect(getRow(1)).toMatchObject({ actionCode: "UNKNOWN", periodNumber: 1 });
    clickButton("Delete row 1");
    expect(currentProtocol).toEqual(createProtocol());
    clickButton("Add Row");

    expect(currentProtocol?.events).toHaveLength(9);
    expect(getRow(8)).toMatchObject({ actionCode: "UNKNOWN", periodNumber: 2 });
  });
});

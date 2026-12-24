import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EngineSettingsDialog } from "../components/EngineSettingsDialog";
import { createStudioEngineClient } from "../services/studioEngineClient";
import { StudioEngineError } from "../services/studioEngineError";
import type { StudioHealthResponse } from "../types/studioEngineTypes";
import {
  createEngineClientMock,
  createHealth,
  type EngineClientMock,
} from "./fixtures/studioFixtures";
import {
  changeField,
  clickButton,
  clickButtonAndSettle,
} from "./fixtures/studioInteractions";

vi.mock("../services/studioEngineClient", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../services/studioEngineClient")
  >()),
  createStudioEngineClient: vi.fn(),
}));

const connection = {
  baseUrl: "http://127.0.0.1:8000",
  apiKey: "test-key",
  isKeyRemembered: false,
};
const OTHER_URL = "http://127.0.0.1:9000";
const CONNECTED_MESSAGE = "Connected to engine 0.1.0.";
const KEY_CLEARED_NOTE = /The API key was cleared because the engine URL changed/;
const handlers = { onSave: vi.fn(), onClearKey: vi.fn(), onClose: vi.fn() };

let client: EngineClientMock;

const renderDialog = (
  props: Partial<React.ComponentProps<typeof EngineSettingsDialog>> = {},
) =>
  render(
    <EngineSettingsDialog
      isOpen
      connection={connection}
      isUrlLocked={false}
      {...handlers}
      {...props}
    />,
  );

/** Keeps connection tests running until the returned function answers the first one. */
const holdHealth = () => {
  const answers: ((health: StudioHealthResponse) => void)[] = [];
  client.getHealth.mockImplementation(
    () => new Promise((resolve) => answers.push(resolve)),
  );
  return () => act(async () => answers[0](createHealth()));
};

beforeEach(() => {
  client = createEngineClientMock();
  vi.mocked(createStudioEngineClient).mockReset().mockReturnValue(client);
});

describe("EngineSettingsDialog", () => {
  it("renders nothing while it is closed", () => {
    renderDialog({ isOpen: false });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the stored settings, a hidden key and how to start the engine", () => {
    renderDialog();

    expect(
      screen.getByRole("dialog", { name: "Local Engine Settings" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Engine URL")).toHaveValue(connection.baseUrl);
    expect(screen.getByLabelText("API Key")).toHaveValue(connection.apiKey);
    expect(screen.getByLabelText("API Key")).toHaveAttribute(
      "type",
      "password",
    );
    expect(screen.getByLabelText("Remember on this device")).not.toBeChecked();
    expect(
      screen.getByText("tta-video-analyzer serve --host 127.0.0.1 --port 8000"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(globalThis.location.origin),
    ).toBeInTheDocument();
  });

  it("saves cleaned settings and closes", () => {
    renderDialog();
    changeField("Engine URL", " https://engine.local:8443/ ");
    changeField("API Key", " new-key ");
    fireEvent.click(screen.getByLabelText("Remember on this device"));

    clickButton("Save Settings");

    expect(handlers.onSave).toHaveBeenCalledExactlyOnceWith({
      baseUrl: "https://engine.local:8443",
      apiKey: "new-key",
      isKeyRemembered: true,
    });
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "Engine URL",
      "engine.local",
      "Enter a full address: http:// for a local loopback address",
    ],
    [
      "Engine URL",
      "http://engine.example.com:8000",
      "https:// for a remote one",
    ],
    ["API Key", "ключ", "The API key may contain only Latin letters"],
  ])("refuses the %s %j", (label, value, message) => {
    renderDialog();
    changeField(label, value);

    clickButton("Save Settings");
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    clickButton("Test Connection");

    expect(handlers.onSave).not.toHaveBeenCalled();
    expect(createStudioEngineClient).not.toHaveBeenCalled();
  });

  it("tests the entered settings without saving them", async () => {
    renderDialog();
    changeField("API Key", "other-key");

    await clickButtonAndSettle("Test Connection");

    expect(createStudioEngineClient).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ apiKey: "other-key" }),
    );
    expect(screen.getByText(CONNECTED_MESSAGE)).toBeInTheDocument();
    expect(handlers.onSave).not.toHaveBeenCalled();
  });

  it("explains a failed test until the settings change", async () => {
    client.listProjects.mockRejectedValue(
      new StudioEngineError("The key is wrong.", "auth", 401),
    );
    renderDialog();

    await clickButtonAndSettle("Test Connection");
    expect(screen.getByRole("alert")).toHaveTextContent("The key is wrong.");
    changeField("API Key", "better-key");

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("drops the result of a test for settings that were changed meanwhile", async () => {
    const answer = holdHealth();
    renderDialog();
    clickButton("Test Connection");
    expect(screen.getByRole("button", { name: "Testing…" })).toBeDisabled();

    changeField("Engine URL", OTHER_URL);
    await answer();

    expect(client.getHealth.mock.calls[0][0]?.signal?.aborted).toBe(true);
    expect(screen.queryByText(CONNECTED_MESSAGE)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Test Connection" }),
    ).toBeEnabled();
  });

  it("shows an engine without a working Studio API as a failure", async () => {
    client.listProjects.mockRejectedValue(
      new StudioEngineError("The Studio API is off.", "unavailable", 503),
    );
    renderDialog();

    await clickButtonAndSettle("Test Connection");

    expect(screen.getByRole("alert")).toHaveTextContent("The Studio API is off.");
  });

  it("never sends the key of one engine to another one", async () => {
    renderDialog({ connection: { ...connection, isKeyRemembered: true } });

    changeField("Engine URL", OTHER_URL);
    expect(screen.getByLabelText("API Key")).toHaveValue("");
    expect(screen.getByLabelText("Remember on this device")).not.toBeChecked();
    expect(screen.getByText(KEY_CLEARED_NOTE)).toBeInTheDocument();
    await clickButtonAndSettle("Test Connection");
    clickButton("Save Settings");

    expect(createStudioEngineClient).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ baseUrl: OTHER_URL, apiKey: "" }),
    );
    expect(handlers.onSave).toHaveBeenCalledExactlyOnceWith({
      baseUrl: OTHER_URL,
      apiKey: "",
      isKeyRemembered: false,
    });
  });

  it("accepts a new key for the new address", () => {
    renderDialog();
    changeField("Engine URL", OTHER_URL);

    changeField("API Key", "new-key");
    expect(screen.queryByText(KEY_CLEARED_NOTE)).not.toBeInTheDocument();
    clickButton("Save Settings");

    expect(handlers.onSave).toHaveBeenCalledExactlyOnceWith({
      baseUrl: OTHER_URL,
      apiKey: "new-key",
      isKeyRemembered: false,
    });
  });

  it("clears a key that was entered before the address changed again", () => {
    renderDialog();
    changeField("Engine URL", OTHER_URL);
    changeField("API Key", "new-key");

    changeField("Engine URL", connection.baseUrl);

    expect(screen.getByLabelText("API Key")).toHaveValue("");
    expect(screen.getByText(KEY_CLEARED_NOTE)).toBeInTheDocument();
  });

  it("keeps the key while the address still means the same engine", () => {
    renderDialog();

    changeField("Engine URL", ` ${connection.baseUrl}/ `);

    expect(screen.getByLabelText("API Key")).toHaveValue(connection.apiKey);
    expect(screen.queryByText(KEY_CLEARED_NOTE)).not.toBeInTheDocument();
  });

  it("does not mention a key when none was entered", () => {
    renderDialog({ connection: { ...connection, apiKey: "" } });

    changeField("Engine URL", OTHER_URL);

    expect(screen.queryByText(KEY_CLEARED_NOTE)).not.toBeInTheDocument();
  });

  describe("when another tab removes the stored key", () => {
    /** Opens the dialog; the returned function removes the stored key. */
    const renderWithRemovableKey = () => {
      const { rerender } = renderDialog();
      return () =>
        rerender(
          <EngineSettingsDialog
            isOpen
            connection={{ ...connection, apiKey: "" }}
            isUrlLocked={false}
            {...handlers}
          />,
        );
    };

    it("drops the key together with the result of its test", async () => {
      const removeStoredKey = renderWithRemovableKey();
      await clickButtonAndSettle("Test Connection");
      expect(screen.getByText(CONNECTED_MESSAGE)).toBeInTheDocument();

      removeStoredKey();

      expect(screen.getByLabelText("API Key")).toHaveValue("");
      expect(screen.queryByText(CONNECTED_MESSAGE)).not.toBeInTheDocument();
    });

    it("stops a running test of the key", async () => {
      const answer = holdHealth();
      const removeStoredKey = renderWithRemovableKey();
      clickButton("Test Connection");

      removeStoredKey();
      expect(client.getHealth.mock.calls[0][0]?.signal?.aborted).toBe(true);
      expect(
        screen.getByRole("button", { name: "Test Connection" }),
      ).toBeEnabled();
      await answer();

      expect(screen.queryByText(CONNECTED_MESSAGE)).not.toBeInTheDocument();
    });

    it("keeps a newly entered key and its running test", async () => {
      const answer = holdHealth();
      const removeStoredKey = renderWithRemovableKey();
      changeField("API Key", "new-key");
      clickButton("Test Connection");

      removeStoredKey();
      expect(screen.getByLabelText("API Key")).toHaveValue("new-key");
      await answer();

      expect(screen.getByText(CONNECTED_MESSAGE)).toBeInTheDocument();
    });
  });

  it("clears the key at once", () => {
    renderDialog({ connection: { ...connection, isKeyRemembered: true } });

    clickButton("Clear Key");

    expect(handlers.onClearKey).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("API Key")).toHaveValue("");
    expect(screen.getByLabelText("Remember on this device")).not.toBeChecked();
  });

  it("has no key to clear before one is entered", () => {
    renderDialog({ connection: { ...connection, apiKey: "" } });

    expect(screen.getByRole("button", { name: "Clear Key" })).toBeDisabled();
  });

  it("keeps the address of an open project with unsaved work", () => {
    renderDialog({ isUrlLocked: true });

    expect(screen.getByLabelText("Engine URL")).toBeDisabled();
    expect(
      screen.getByText(/Save or close the open project/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("API Key")).toBeEnabled();
  });
});

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StudioHeader } from "../components/StudioHeader";
import type { EngineConnectionStatus } from "../hooks/useStudioConnection";
import { clickButton } from "./fixtures/studioInteractions";

describe("StudioHeader", () => {
  it.each<[EngineConnectionStatus, string]>([
    ["checking", "Checking…"],
    ["connected", "Connected"],
    ["auth_error", "Auth Error"],
    ["disconnected", "Disconnected"],
  ])("shows the engine status %s", (status, label) => {
    render(
      <StudioHeader
        status={status}
        message="Details of the last check."
        onBackToMenu={vi.fn()}
        onOpenSettings={vi.fn()}
      />,
    );

    const pill = screen.getByRole("status", { name: "Local engine status" });
    expect(pill).toHaveTextContent(label);
    expect(pill).toHaveAttribute("title", "Details of the last check.");
  });

  it("offers the way back and the settings", () => {
    const onBackToMenu = vi.fn();
    const onOpenSettings = vi.fn();
    render(
      <StudioHeader
        status="connected"
        message=""
        onBackToMenu={onBackToMenu}
        onOpenSettings={onOpenSettings}
      />,
    );

    clickButton(/Back to Menu/);
    clickButton("Engine Settings");

    expect(onBackToMenu).toHaveBeenCalledTimes(1);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });
});

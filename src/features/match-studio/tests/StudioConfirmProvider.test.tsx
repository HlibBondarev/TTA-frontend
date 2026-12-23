import { render, renderHook, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StudioConfirmProvider } from "../components/StudioConfirmProvider";
import { useStudioConfirm } from "../hooks/studioConfirmContext";
import { clickButton } from "./fixtures/studioInteractions";

const onConfirm = vi.fn();

const Trigger = () => {
  const confirm = useStudioConfirm();
  return (
    <button
      type="button"
      onClick={() =>
        confirm({
          title: "Delete Draft",
          message: "Delete the draft for good?",
          confirmLabel: "Delete It",
          onConfirm,
        })
      }
    >
      Remove
    </button>
  );
};

const renderTrigger = () => {
  render(
    <StudioConfirmProvider>
      <Trigger />
    </StudioConfirmProvider>,
  );
  const trigger = screen.getByRole("button", { name: "Remove" });
  trigger.focus();
  clickButton("Remove");
  return trigger;
};

describe("StudioConfirmProvider", () => {
  it("asks before the action runs and blocks everything behind the question", () => {
    const trigger = renderTrigger();

    const dialog = screen.getByRole("dialog", { name: "Delete Draft" });
    expect(dialog).toHaveTextContent("Delete the draft for good?");
    expect(trigger.closest("[inert]")).not.toBeNull();
    expect(dialog.closest("[inert]")).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("does nothing when the question is cancelled", () => {
    const trigger = renderTrigger();

    clickButton("Cancel");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(trigger.closest("[inert]")).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("runs the action once it is confirmed", () => {
    renderTrigger();

    clickButton("Delete It");

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("cannot be used outside of the provider", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => renderHook(() => useStudioConfirm())).toThrow(
      "useStudioConfirm needs a StudioConfirmProvider.",
    );
    errorSpy.mockRestore();
  });
});

import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useUnloadWarning } from "../hooks/useUnloadWarning";

const isUnloadPrevented = (): boolean => {
  const event = new Event("beforeunload", { cancelable: true });
  globalThis.dispatchEvent(event);
  return event.defaultPrevented;
};

describe("useUnloadWarning", () => {
  it("asks before the tab is closed only while work would be lost", () => {
    const { rerender, unmount } = renderHook(
      ({ isEnabled }) => useUnloadWarning(isEnabled),
      { initialProps: { isEnabled: false } },
    );
    expect(isUnloadPrevented()).toBe(false);

    rerender({ isEnabled: true });
    expect(isUnloadPrevented()).toBe(true);

    rerender({ isEnabled: false });
    expect(isUnloadPrevented()).toBe(false);

    rerender({ isEnabled: true });
    unmount();
    expect(isUnloadPrevented()).toBe(false);
  });
});

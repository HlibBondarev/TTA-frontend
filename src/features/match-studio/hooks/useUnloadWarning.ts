import { useEffect } from "react";

/** Makes the browser ask before the tab is closed or reloaded while work would be lost. */
export function useUnloadWarning(isEnabled: boolean): void {
  useEffect(() => {
    if (!isEnabled) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    globalThis.addEventListener("beforeunload", warn);
    return () => globalThis.removeEventListener("beforeunload", warn);
  }, [isEnabled]);
}

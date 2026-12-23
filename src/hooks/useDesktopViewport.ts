import { useSyncExternalStore } from "react";

/** Smallest viewport width that desktop-only features such as Match Studio support. */
export const DESKTOP_MIN_WIDTH_PX = 1024;

const DESKTOP_MEDIA_QUERY = `(min-width: ${DESKTOP_MIN_WIDTH_PX}px)`;

/** JSDOM does not implement `matchMedia`, so the hook then falls back to the window width. */
const getDesktopMediaQuery = (): MediaQueryList | null =>
  typeof globalThis.matchMedia === "function"
    ? globalThis.matchMedia(DESKTOP_MEDIA_QUERY)
    : null;

const subscribeToViewport = (onChange: () => void): (() => void) => {
  const target: EventTarget = getDesktopMediaQuery() ?? globalThis.window;
  const eventName = target === globalThis.window ? "resize" : "change";
  target.addEventListener(eventName, onChange);
  return () => target.removeEventListener(eventName, onChange);
};

const isDesktopViewport = (): boolean =>
  getDesktopMediaQuery()?.matches ??
  globalThis.innerWidth >= DESKTOP_MIN_WIDTH_PX;

/** Reports whether the viewport is wide enough for desktop-only features, and follows changes. */
export function useDesktopViewport(): boolean {
  return useSyncExternalStore(subscribeToViewport, isDesktopViewport);
}

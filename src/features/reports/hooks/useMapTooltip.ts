import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  type FocusEvent,
  type RefObject,
} from "react";

/** Time to move the pointer from a marker to its tooltip, or back. */
const HOVER_LEAVE_DELAY_MS = 150;
const FOCUSABLE_ELEMENTS =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
/** Marks the event markers of a map; a click anywhere else on the map closes the tooltip. */
const MARKER_SELECTOR = '[data-map-marker="true"]';

export interface MapTooltipOptions {
  /** Whether a tooltip with controls is shown. Any other tooltip only follows the pointer. */
  isInteractive: boolean;
  selectedEventId: string | null;
  /** Event of the tooltip. */
  activeEventId: string | undefined;
  /** Whether a clip is open that was started from the tooltip, which has to outlast it. */
  isVideoOpen: boolean;
  onMarkerClick: (eventId: string) => void;
  onMarkerMouseEnter: (eventId: string) => void;
  onMarkerMouseLeave: () => void;
  onClear: () => void;
  pauseAutoDismiss: () => void;
  resumeAutoDismiss: () => void;
}

/** What the element of the tooltip needs to keep itself open. */
export interface MapTooltipProps {
  ref: RefObject<HTMLDivElement | null>;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onBlur: (event: FocusEvent<HTMLDivElement>) => void;
}

export interface MapTooltip {
  containerRef: RefObject<HTMLDivElement | null>;
  activeMarkerRef: RefObject<SVGGElement | null>;
  containerProps: {
    onFocus: () => void;
    onBlur: (event: FocusEvent<HTMLDivElement>) => void;
  };
  markerProps: {
    onMarkerClick: (eventId: string) => void;
    onMouseEnter: (eventId: string) => void;
    onMouseLeave: () => void;
    /** Moves the focus to the tooltip of the active marker; `false` if that is not possible. */
    onActiveMarkerTab: () => boolean;
  };
  tooltipProps: MapTooltipProps;
}

const isFocusLeaving = ({
  currentTarget,
  relatedTarget,
}: FocusEvent<HTMLDivElement>): boolean =>
  !currentTarget.contains(relatedTarget as Node | null);

/**
 * Keeps the tooltip of an event map open while somebody uses it.
 *
 * It does not dismiss itself while the pointer or the focus is inside, or while a clip is open that
 * was started from it. `Tab` leads from the active marker into the tooltip, `Shift+Tab` back and
 * `Escape` closes it. A tooltip without controls has none of this.
 */
export function useMapTooltip({
  isInteractive,
  selectedEventId,
  activeEventId,
  isVideoOpen,
  onMarkerClick,
  onMarkerMouseEnter,
  onMarkerMouseLeave,
  onClear,
  pauseAutoDismiss,
  resumeAutoDismiss,
}: MapTooltipOptions): MapTooltip {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const activeMarkerRef = useRef<SVGGElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isPointerInsideRef = useRef(false);
  const isFocusInsideRef = useRef(false);
  /** Whether the pointer has left, but the tooltip stays open for another reason. */
  const isHoverClearDeferredRef = useRef(false);
  const isVideoOpenRef = useRef(isVideoOpen);

  // The focus leaves the map while the clip opens, so this has to be known before that.
  useLayoutEffect(() => {
    isVideoOpenRef.current = isVideoOpen;
  }, [isVideoOpen]);

  const isFocusWithinTooltip = (): boolean =>
    tooltipRef.current?.contains(document.activeElement) ?? false;

  const clearLeaveTimer = () => {
    if (leaveTimerRef.current === null) return;
    clearTimeout(leaveTimerRef.current);
    leaveTimerRef.current = null;
  };

  const maybeResumeAutoDismiss = () => {
    if (
      isPointerInsideRef.current ||
      isFocusInsideRef.current ||
      isVideoOpenRef.current
    ) {
      return;
    }
    resumeAutoDismiss();
  };

  const clearDeferredHover = () => {
    if (!isHoverClearDeferredRef.current || isPointerInsideRef.current) return;
    isHoverClearDeferredRef.current = false;
    onMarkerMouseLeave();
  };

  const enterEvent = (eventId: string) => {
    isHoverClearDeferredRef.current = false;
    clearLeaveTimer();
    onMarkerMouseEnter(eventId);
  };

  const leaveEvent = () => {
    clearLeaveTimer();
    if (!isInteractive) {
      onMarkerMouseLeave();
      return;
    }
    leaveTimerRef.current = setTimeout(() => {
      leaveTimerRef.current = null;
      isHoverClearDeferredRef.current =
        isFocusWithinTooltip() || isVideoOpenRef.current;
      if (!isHoverClearDeferredRef.current) onMarkerMouseLeave();
    }, HOVER_LEAVE_DELAY_MS);
  };

  const focusTooltip = (): boolean => {
    const tooltip = tooltipRef.current;
    if (!isInteractive || !tooltip) return false;
    const firstControl =
      tooltip.querySelector<HTMLElement>(FOCUSABLE_ELEMENTS);
    (firstControl ?? tooltip).focus();
    return true;
  };

  const focusActiveMarker = (): boolean => {
    activeMarkerRef.current?.focus();
    return activeMarkerRef.current !== null;
  };

  const isFocusAtTooltipStart = (): boolean => {
    const tooltip = tooltipRef.current;
    if (!tooltip || !isFocusWithinTooltip()) return false;
    const firstControl = tooltip.querySelector(FOCUSABLE_ELEMENTS);
    return (
      firstControl === null ||
      document.activeElement === firstControl ||
      document.activeElement === tooltip
    );
  };

  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      // The tooltip disappears, so the focus would get lost with it.
      if (isFocusWithinTooltip()) focusActiveMarker();
      onClear();
      return;
    }
    if (event.key !== "Tab") return;
    pauseAutoDismiss();
    if (event.shiftKey && isFocusAtTooltipStart() && focusActiveMarker()) {
      event.preventDefault();
    }
  });

  const handleClick = useEffectEvent(({ target }: MouseEvent) => {
    if (!(target instanceof Element)) return;
    const isInUse =
      tooltipRef.current?.contains(target) || target.closest(MARKER_SELECTOR);
    if (!isInUse) onClear();
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !isInteractive) return;
    const onKeyDown = (event: KeyboardEvent) => handleKeyDown(event);
    const onClick = (event: MouseEvent) => handleClick(event);
    container.addEventListener("keydown", onKeyDown);
    container.addEventListener("click", onClick);
    return () => {
      container.removeEventListener("keydown", onKeyDown);
      container.removeEventListener("click", onClick);
      isPointerInsideRef.current = false;
      isHoverClearDeferredRef.current = false;
    };
  }, [isInteractive]);

  const holdFocusedSelection = useEffectEvent(() => {
    if (containerRef.current?.contains(document.activeElement)) {
      isFocusInsideRef.current = true;
    }
    if (isInteractive && isFocusInsideRef.current) pauseAutoDismiss();
  });
  useEffect(() => {
    holdFocusedSelection();
  }, [selectedEventId, isInteractive]);

  const followVideo = useEffectEvent((isOpen: boolean) => {
    if (isOpen) {
      // The clip covers the map, so nothing tells when the pointer really leaves the tooltip.
      isPointerInsideRef.current = false;
      isHoverClearDeferredRef.current = true;
      pauseAutoDismiss();
      return;
    }
    if (!isFocusWithinTooltip()) clearDeferredHover();
    maybeResumeAutoDismiss();
  });
  useEffect(() => {
    followVideo(isVideoOpen);
  }, [isVideoOpen]);

  useEffect(
    () => () => {
      if (leaveTimerRef.current !== null) clearTimeout(leaveTimerRef.current);
    },
    [],
  );

  return {
    containerRef,
    activeMarkerRef,
    containerProps: {
      onFocus: () => {
        isFocusInsideRef.current = true;
        if (isInteractive) pauseAutoDismiss();
      },
      onBlur: (event) => {
        if (!isFocusLeaving(event)) return;
        isFocusInsideRef.current = false;
        maybeResumeAutoDismiss();
      },
    },
    markerProps: {
      onMarkerClick,
      onMouseEnter: enterEvent,
      onMouseLeave: leaveEvent,
      onActiveMarkerTab: focusTooltip,
    },
    tooltipProps: {
      ref: tooltipRef,
      onMouseEnter: () => {
        isPointerInsideRef.current = true;
        pauseAutoDismiss();
        if (activeEventId) enterEvent(activeEventId);
      },
      onMouseLeave: () => {
        isPointerInsideRef.current = false;
        maybeResumeAutoDismiss();
        leaveEvent();
      },
      onBlur: (event) => {
        if (isFocusLeaving(event) && !isVideoOpenRef.current) {
          clearDeferredHover();
        }
      },
    },
  };
}

import React, { useMemo, useState } from "react";
import DOMPurify from "dompurify";
import type { GameEventResponse } from "../../../services/reportService";
import type { EventDefinitionLookup } from "../../../db/ttaDatabase";
import { useMapTooltip, type MapTooltipProps } from "../hooks/useMapTooltip";
import { useShotMap, type RenderableShotPoint } from "../hooks/useShotMap";
import { isValidVideoTimeSec } from "../utils/videoClipUrlUtils";
import { toVideoClip, type PlayVideoHandler } from "../utils/videoClipUtils";
import { WatchClipButton } from "./WatchClipButton";

export interface MatchShotMapProps {
  events: GameEventResponse[];
  eventDefinitionsMap: Map<string, EventDefinitionLookup>;
  shotMap?: string | null;
  /** Opens the clip of an event; omitted if the match has no video that can be played. */
  onPlayVideo?: PlayVideoHandler;
  /** Whether such a clip is open. */
  isVideoOpen?: boolean;
}

const formatMatchTime = (timeStr?: string): string => {
  if (!timeStr) return "";
  return timeStr.split(".")[0];
};

const ShotMarker: React.FC<{
  point: RenderableShotPoint;
  dimensions: { width: number; height: number };
  /** Set for the marker whose tooltip is shown. */
  activeMarkerRef?: React.Ref<SVGGElement>;
  onMarkerClick: (id: string) => void;
  onMouseEnter: (id: string) => void;
  onMouseLeave: () => void;
  onActiveMarkerTab: () => boolean;
}> = ({
  point,
  dimensions,
  activeMarkerRef,
  onMarkerClick,
  onMouseEnter,
  onMouseLeave,
  onActiveMarkerTab,
}) => {
  const { event, cx, cy, shortCode, isSelected, isHovered, shotCategory } =
    point;
  if (!event.id) return null;

  const eventId = event.id;
  const isHighlighted = isSelected || isHovered;

  let colorClasses = "fill-sky-500 stroke-sky-300";
  if (shotCategory === "goal") {
    colorClasses = "fill-emerald-500 stroke-emerald-300";
  } else if (shotCategory === "conceded_goal") {
    colorClasses = "fill-rose-600 stroke-rose-300";
  } else if (shotCategory === "miss") {
    colorClasses = "fill-amber-400 stroke-amber-200";
  }

  const label =
    event.playerNumber != null ? `${event.playerNumber}` : shortCode;

  let playerPart = "Player";
  if (event.playerNumber != null) {
    playerPart = `Player #${event.playerNumber}`;
    if (event.playerName) {
      playerPart += ` (${event.playerName})`;
    }
  }

  const actionPart = event.eventName || "Shot";
  const periodPart = event.periodNumber ? `, Q${event.periodNumber}` : "";
  const timePart = event.normalizedMatchTime
    ? ` ${formatMatchTime(event.normalizedMatchTime)}`
    : "";

  const ariaLabel = `${playerPart}: ${actionPart}${periodPart}${timePart}`;

  const handleKeyDown = (e: React.KeyboardEvent<SVGGElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      onMarkerClick(eventId);
      return;
    }
    const isLeavingForTooltip =
      e.key === "Tab" && !e.shiftKey && activeMarkerRef !== undefined;
    if (isLeavingForTooltip && onActiveMarkerTab()) e.preventDefault();
  };

  const minDim = Math.min(dimensions.width, dimensions.height);
  const baseRadius = minDim * 0.045;
  const hoverRadius = minDim * 0.058;
  const radius = isHighlighted ? hoverRadius : baseRadius;
  const strokeWidth = minDim * 0.012;
  const focusStrokeWidth = Number((minDim * 0.018).toFixed(4));
  const fontSize = minDim * 0.052;
  const textY = minDim * 0.018;

  return (
    <g
      ref={activeMarkerRef}
      data-map-marker="true"
      role="button"
      tabIndex={0}
      aria-label={ariaLabel}
      transform={`translate(${cx}, ${cy})`}
      onClick={(e) => {
        e.stopPropagation();
        onMarkerClick(eventId);
      }}
      onKeyDown={handleKeyDown}
      onMouseEnter={() => onMouseEnter(eventId)}
      onMouseLeave={onMouseLeave}
      className="group cursor-pointer focus:outline-none focus-visible:outline-none"
    >
      <circle
        cx={0}
        cy={0}
        r={radius}
        strokeWidth={strokeWidth}
        style={
          {
            "--focus-stroke-width": `${focusStrokeWidth}`,
          } as React.CSSProperties
        }
        className={`${colorClasses} shadow-md transition-all duration-150 group-focus-visible:stroke-white group-focus-visible:[stroke-width:var(--focus-stroke-width)]`}
      />
      <text
        x={0}
        y={textY}
        fontSize={fontSize}
        textAnchor="middle"
        className="fill-slate-950 font-mono font-black pointer-events-none select-none"
      >
        {label}
      </text>
    </g>
  );
};

const getTooltipVisibilityClass = (
  isVisible: boolean,
  isInteractive: boolean,
): string => {
  if (!isVisible) return "opacity-0 pointer-events-none invisible";
  return `opacity-100 ${isInteractive ? "pointer-events-auto" : "pointer-events-none"}`;
};

const ShotTooltip: React.FC<{
  tooltipProps: MapTooltipProps;
  activeEvent: GameEventResponse | null;
  isVisible: boolean;
  /** Whether the pointer and the focus can get into the tooltip. */
  isInteractive: boolean;
  onPlayVideo?: PlayVideoHandler;
}> = ({
  tooltipProps,
  activeEvent,
  isVisible,
  isInteractive,
  onPlayVideo,
}) => {
  const [prevActiveEvent, setPrevActiveEvent] =
    useState<GameEventResponse | null>(activeEvent);
  const [displayEvent, setDisplayEvent] = useState<GameEventResponse | null>(
    activeEvent,
  );

  if (activeEvent !== prevActiveEvent) {
    setPrevActiveEvent(activeEvent);
    if (activeEvent) {
      setDisplayEvent(activeEvent);
    }
  }

  if (!displayEvent) return null;

  const locX = Number(displayEvent.shotLocationX ?? 50);
  const rawLocY = Number(100 - Number(displayEvent.shotLocationY ?? 50));
  const locY = Math.max(0, Math.min(100, rawLocY));
  const headerColor = displayEvent.isPositive
    ? "text-emerald-400"
    : "text-rose-400";

  const topPercent =
    locY < 45 ? Math.min(85, locY + 4) : Math.max(15, locY - 4);
  const verticalPositionClass = locY < 45 ? "mt-0" : "-translate-y-full";
  const clip = toVideoClip(displayEvent, {
    number: displayEvent.playerNumber,
    name: displayEvent.playerName,
  });

  return (
    <div
      {...tooltipProps}
      tabIndex={-1}
      className={`absolute z-30 min-w-36 max-w-48 p-1.5 bg-gray-900/95 border border-gray-700 text-white rounded-lg shadow-xl text-[9.5px] leading-tight backdrop-blur-md select-none outline-none transition-all duration-150 transform ${verticalPositionClass} ${getTooltipVisibilityClass(isVisible, isInteractive)}`}
      style={{
        left: `clamp(0.25rem, calc(${locX}% - 4.5rem), calc(100% - 9.5rem))`,
        top: `${topPercent}%`,
      }}
    >
      <div
        className={`font-bold border-b border-gray-800 pb-0.5 mb-1 truncate ${headerColor}`}
      >
        #{displayEvent.playerNumber ?? "-"}{" "}
        {displayEvent.playerName || "Player"}
      </div>

      <div className="font-mono text-amber-400 text-[9px] font-bold mb-0.5">
        Q{displayEvent.periodNumber ?? "-"}
        {displayEvent.normalizedMatchTime
          ? ` ${formatMatchTime(displayEvent.normalizedMatchTime)}`
          : ""}
      </div>

      <div className="font-semibold text-white truncate text-[9px]">
        {displayEvent.eventName || "Shot"}
      </div>

      {clip && onPlayVideo && (
        <WatchClipButton clip={clip} onPlayVideo={onPlayVideo} />
      )}
    </div>
  );
};

export const MatchShotMap: React.FC<MatchShotMapProps> = ({
  events,
  eventDefinitionsMap,
  shotMap,
  onPlayVideo,
  isVideoOpen = false,
}) => {
  const safeSvg = useMemo(
    () =>
      shotMap
        ? DOMPurify.sanitize(shotMap, {
            USE_PROFILES: { svg: true, svgFilters: true },
          })
        : null,
    [shotMap],
  );

  const {
    activeEvent,
    selectedEventId,
    renderablePoints,
    dimensions,
    handleMarkerClick,
    handleMarkerMouseEnter,
    handleMarkerMouseLeave,
    handleClearActiveEvent,
    pauseAutoDismiss,
    resumeAutoDismiss,
  } = useShotMap({
    events,
    eventDefinitionsMap,
    shotMap,
  });

  const hasTooltip =
    activeEvent?.shotLocationX != null && activeEvent?.shotLocationY != null;
  const isInteractive =
    hasTooltip &&
    onPlayVideo !== undefined &&
    isValidVideoTimeSec(activeEvent.videoTimeSec);

  const {
    containerRef,
    activeMarkerRef,
    containerProps,
    markerProps,
    tooltipProps,
  } = useMapTooltip({
    isInteractive,
    selectedEventId,
    activeEventId: activeEvent?.id,
    isVideoOpen,
    onMarkerClick: handleMarkerClick,
    onMarkerMouseEnter: handleMarkerMouseEnter,
    onMarkerMouseLeave: handleMarkerMouseLeave,
    onClear: handleClearActiveEvent,
    pauseAutoDismiss,
    resumeAutoDismiss,
  });

  if (!safeSvg) {
    return null;
  }

  if (!dimensions) {
    return (
      <div className="w-full p-4 bg-gray-900/80 border border-gray-800 rounded-xl text-center text-xs text-gray-400">
        Shot map scheme unavailable
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      {...containerProps}
      className="relative w-full bg-blue-950/60 border border-blue-900/60 rounded-2xl select-none"
      style={{ aspectRatio: dimensions.aspectRatio }}
    >
      <div
        className="w-full h-auto pointer-events-none opacity-90 rounded-2xl overflow-hidden [&>svg]:w-full [&>svg]:h-auto [&>svg]:block"
        dangerouslySetInnerHTML={{ __html: safeSvg }}
      />

      <svg
        viewBox={`0 0 ${dimensions.width} ${dimensions.height}`}
        className="absolute inset-0 w-full h-full"
        aria-label="Match Shot Map"
        onClick={handleClearActiveEvent}
      >
        {renderablePoints.map((point) => (
          <ShotMarker
            key={point.event.id}
            point={point}
            dimensions={dimensions}
            activeMarkerRef={
              activeEvent?.id === point.event.id ? activeMarkerRef : undefined
            }
            {...markerProps}
          />
        ))}
      </svg>

      <ShotTooltip
        tooltipProps={tooltipProps}
        activeEvent={activeEvent}
        isVisible={hasTooltip}
        isInteractive={isInteractive}
        onPlayVideo={onPlayVideo}
      />
    </div>
  );
};

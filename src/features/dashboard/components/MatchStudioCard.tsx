import React from "react";
import {
  DESKTOP_MIN_WIDTH_PX,
  useDesktopViewport,
} from "../../../hooks/useDesktopViewport";

interface MatchStudioCardProps {
  onOpen: () => void;
}

/** Hub card of the desktop-only Match Studio workspace; disabled on narrow screens. */
export const MatchStudioCard: React.FC<MatchStudioCardProps> = ({ onOpen }) => {
  const isDesktop = useDesktopViewport();

  return (
    <button
      type="button"
      disabled={!isDesktop}
      onClick={onOpen}
      className="p-4 bg-linear-to-r from-amber-900/40 to-orange-900/40 enabled:hover:from-amber-900/60 enabled:hover:to-orange-900/60 border border-amber-700/50 rounded-2xl text-left transition-all shadow-lg group enabled:cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
    >
      <div className="flex items-center justify-between mb-1">
        <h3 className="text-sm font-black uppercase text-amber-400 group-enabled:group-hover:text-amber-300">
          Match Studio
        </h3>
        {isDesktop ? (
          <span className="text-xs text-amber-400 font-bold group-hover:translate-x-1 transition-transform">
            →
          </span>
        ) : (
          <span className="shrink-0 rounded-full border border-amber-700 bg-amber-950 px-2 py-0.5 text-[9px] font-bold uppercase text-amber-300">
            Desktop only
          </span>
        )}
      </div>
      <p className="text-[11px] text-gray-400 leading-tight">
        Stitch period videos, verify the paper protocol, and analyze both teams
        with the local video engine.
      </p>
      {!isDesktop && (
        <p className="mt-2 text-[11px] font-semibold text-amber-300">
          Requires a desktop screen (≥ {DESKTOP_MIN_WIDTH_PX}px)
        </p>
      )}
    </button>
  );
};

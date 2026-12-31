import React from "react";
import type { PlayVideoHandler, VideoClip } from "../utils/videoClipUtils";

/** The variation selector keeps browsers from drawing the symbol as a colored emoji. */
export const PlaySymbol: React.FC = () => (
  <span aria-hidden="true">{"\u25B6\uFE0E"}</span>
);

interface PlayClipButtonProps {
  clip: VideoClip;
  onPlayVideo: PlayVideoHandler;
  /** Needed for a button that shows only a symbol. */
  label?: string;
  className: string;
  children: React.ReactNode;
}

/** Opens the clip of an event. */
export const PlayClipButton: React.FC<PlayClipButtonProps> = ({
  clip,
  onPlayVideo,
  label,
  className,
  children,
}) => (
  <button
    type="button"
    aria-label={label}
    onClick={({ currentTarget }) => {
      // Safari does not focus a clicked button, but the focus has to return here after the clip.
      currentTarget.focus();
      onPlayVideo(clip);
    }}
    className={className}
  >
    {children}
  </button>
);

/** Play trigger in the tooltip of a map. */
export const WatchClipButton: React.FC<
  Pick<PlayClipButtonProps, "clip" | "onPlayVideo">
> = (props) => (
  <PlayClipButton
    {...props}
    className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-md bg-indigo-600 px-2 py-1 text-[10px] font-bold text-white transition-colors hover:bg-indigo-500 focus-visible:outline-2 focus-visible:outline-white"
  >
    <PlaySymbol /> Watch Clip
  </PlayClipButton>
);

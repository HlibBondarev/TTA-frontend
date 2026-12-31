import React, { useEffect, useMemo, useState } from "react";
import { useReviewVideo } from "../../match-studio/hooks/useReviewVideo";
import { createStudioEngineClient } from "../../match-studio/services/studioEngineClient";
import {
  isRememberedKeyRemoved,
  loadStudioConnection,
  normalizeEngineUrl,
  withoutApiKey,
  type StudioConnection,
} from "../../match-studio/utils/studioConnectionStorage";
import { useClipPlayback } from "../hooks/useClipPlayback";
import type { StudioEngineSource } from "../utils/videoClipUrlUtils";
import { ClipButton, ClipNotice } from "./ClipControls";
import { ClipVideo } from "./ClipVideo";

interface StudioClipPlayerProps {
  source: StudioEngineSource;
  startSec: number;
}

const isConnectionOf = (
  { baseUrl }: StudioConnection,
  { engineBaseUrl }: StudioEngineSource,
): boolean => normalizeEngineUrl(baseUrl) === engineBaseUrl;

const EngineNotice: React.FC<{
  source: StudioEngineSource;
  reason: string;
  onRetry: () => void;
}> = ({ source, reason, onRetry }) => (
  <ClipNotice actions={<ClipButton onClick={onRetry}>Retry</ClipButton>}>
    <p className="font-bold">{reason}</p>
    <p>
      {`This video is hosted on the local Match Studio engine at ${source.engineBaseUrl}. Start the engine, save this address and its API key in Match Studio → Engine Settings, then retry.`}
    </p>
  </ClipNotice>
);

interface StudioClipProps extends StudioClipPlayerProps {
  /** Key that was saved for the engine of the source. */
  apiKey: string;
  onRetry: () => void;
}

const StudioClip: React.FC<StudioClipProps> = ({
  source,
  startSec,
  apiKey,
  onRetry,
}) => {
  const { engineBaseUrl, projectId } = source;
  const client = useMemo(
    () => createStudioEngineClient({ baseUrl: engineBaseUrl, apiKey }),
    [engineBaseUrl, apiKey],
  );
  const playback = useClipPlayback(startSec);
  const video = useReviewVideo(client, projectId, playback.videoRef);
  return (
    <ClipVideo
      playback={playback}
      onLoaded={() => {
        video.handleLoaded();
        playback.startOnce();
      }}
      onError={video.handleError}
    >
      {video.errorMessage && (
        <EngineNotice
          source={source}
          reason={video.errorMessage}
          onRetry={() => {
            onRetry();
            video.retry();
          }}
        />
      )}
    </ClipVideo>
  );
};

/**
 * Plays a clip of a review video that only its local engine has.
 *
 * The saved API key gets a media token for the video. It is only ever sent to the engine it was
 * saved for, and never becomes a part of an address. Clearing a remembered key in another tab closes
 * the video, which also ends the renewal of its token.
 */
export const StudioClipPlayer: React.FC<StudioClipPlayerProps> = ({
  source,
  startSec,
}) => {
  const [connection, setConnection] = useState(loadStudioConnection);
  const reloadConnection = () => setConnection(loadStudioConnection());

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (!isRememberedKeyRemoved(event)) return;
      setConnection((active) =>
        active.isKeyRemembered ? withoutApiKey(active) : active,
      );
    };
    globalThis.addEventListener("storage", handleStorage);
    return () => globalThis.removeEventListener("storage", handleStorage);
  }, []);

  if (!isConnectionOf(connection, source)) {
    return (
      <EngineNotice
        source={source}
        reason={`Engine Settings of this browser hold another address: ${connection.baseUrl}.`}
        onRetry={reloadConnection}
      />
    );
  }
  if (connection.apiKey === "") {
    return (
      <EngineNotice
        source={source}
        reason="This browser has no API key for the engine."
        onRetry={reloadConnection}
      />
    );
  }
  return (
    <StudioClip
      source={source}
      startSec={startSec}
      apiKey={connection.apiKey}
      onRetry={reloadConnection}
    />
  );
};

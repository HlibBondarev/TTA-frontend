import React, { useId, useState } from "react";
import { InteractivePlayground } from "../../matches/components/InteractivePlayground";
import { InteractiveShotMap } from "../../matches/components/InteractiveShotMap";
import { ARROW_KEYS_ATTRIBUTE } from "../hooks/usePlayerShortcuts";
import type {
  StudioDraftEvent,
  StudioSportConfiguration,
} from "../types/studioEngineTypes";
import { assignLocation, assignShotLocation } from "../utils/reviewEditUtils";
import {
  describeSpatialSync,
  type SpatialMap,
  type SpatialSyncInput,
} from "../utils/spatialSyncUtils";
import { StudioButton, StudioPanel, StudioToggleGroup } from "./StudioControls";

/** Some matches were played without a shot map, but a position that is known can be removed. */
const hasShotMap = ({
  isShot,
  shotLocationX,
  shotLocationY,
}: StudioDraftEvent): boolean =>
  isShot || shotLocationX !== null || shotLocationY !== null;

interface PairSyncProps {
  /** What a click on the map does to the event of the other team. */
  status: string;
  isEnabled: boolean;
  onChange: (isEnabled: boolean) => void;
}

const PairSync: React.FC<PairSyncProps> = ({ status, isEnabled, onChange }) => {
  const inputId = useId();
  const statusId = useId();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-200">
      <span className="flex items-center gap-2">
        <input
          id={inputId}
          type="checkbox"
          checked={isEnabled}
          aria-describedby={statusId}
          onChange={({ target }) => onChange(target.checked)}
        />
        <label htmlFor={inputId}>Sync paired event</label>
      </span>
      <span
        id={statusId}
        role="status"
        aria-live="polite"
        className="text-[11px] text-gray-400"
      >
        {status}
      </span>
    </div>
  );
};

export interface SpatialPlacement {
  label: string;
  changes: Partial<StudioDraftEvent>;
  map: SpatialMap;
  /** Whether the event of the other team gets its place as well. */
  isSynced: boolean;
}

export interface SpatialMapsPanelProps
  extends Pick<SpatialSyncInput, "pairs" | "labelEvent"> {
  event: StudioDraftEvent | null;
  /** Event of the other team that belongs to the same action. */
  partner: StudioDraftEvent | null;
  configuration: StudioSportConfiguration;
  onPlace: (placement: SpatialPlacement) => void;
}

/** Places the selected event on the field and, if it is a shot, on the goal. */
export const SpatialMapsPanel: React.FC<SpatialMapsPanelProps> = ({
  event,
  partner,
  pairs,
  labelEvent,
  configuration,
  onPlace,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [chosenMap, setChosenMap] = useState<SpatialMap>("field");
  const [isSynced, setIsSynced] = useState(true);
  const isShot = event !== null && hasShotMap(event);
  const map = isShot ? chosenMap : "field";
  return (
    <StudioPanel
      title="Spatial Maps"
      description="Optional: where the event happened and where the shot went."
      actions={
        <StudioButton
          aria-expanded={isOpen}
          onClick={() => setIsOpen(!isOpen)}
        >
          {isOpen ? "Hide Maps" : "Show Maps"}
        </StudioButton>
      }
    >
      {isOpen && !event && (
        <p className="text-xs text-gray-400">Select an event first.</p>
      )}
      {isOpen && event && (
        <div className="space-y-3" {...{ [ARROW_KEYS_ATTRIBUTE]: true }}>
          <StudioToggleGroup
            label="Map"
            options={[
              { value: "field", label: "Field" },
              { value: "goal", label: "Goal", isDisabled: !isShot },
            ]}
            value={map}
            onChange={setChosenMap}
          />
          <PairSync
            status={describeSpatialSync({
              map,
              event,
              partner,
              pairs,
              isEnabled: isSynced,
              labelEvent,
            })}
            isEnabled={isSynced}
            onChange={setIsSynced}
          />
          {map === "field" ? (
            <InteractivePlayground
              playground={configuration.playground}
              locationX={event.locationX}
              locationY={event.locationY}
              onLocationSelect={(x, y) =>
                onPlace({
                  label: "Field location",
                  changes: assignLocation(x, y),
                  map,
                  isSynced,
                })
              }
            />
          ) : (
            <InteractiveShotMap
              shotMap={configuration.shotMap}
              shotLocationX={event.shotLocationX}
              shotLocationY={event.shotLocationY}
              onShotLocationSelect={(x, y) =>
                onPlace({
                  label: "Shot location",
                  changes: assignShotLocation(x, y),
                  map,
                  isSynced,
                })
              }
            />
          )}
          {map === "goal" && !configuration.shotMap && (
            <p className="text-xs text-gray-400">
              This tournament has no map of the goal.
            </p>
          )}
        </div>
      )}
    </StudioPanel>
  );
};

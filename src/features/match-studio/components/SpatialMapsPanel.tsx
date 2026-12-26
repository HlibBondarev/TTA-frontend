import React, { useState } from "react";
import { InteractivePlayground } from "../../matches/components/InteractivePlayground";
import { InteractiveShotMap } from "../../matches/components/InteractiveShotMap";
import { ARROW_KEYS_ATTRIBUTE } from "../hooks/usePlayerShortcuts";
import type {
  StudioDraftEvent,
  StudioSportConfiguration,
} from "../types/studioEngineTypes";
import { assignLocation, assignShotLocation } from "../utils/reviewEditUtils";
import { StudioButton, StudioPanel, StudioToggleGroup } from "./StudioControls";

type SpatialMap = "field" | "goal";

/** Some matches were played without a shot map, but a position that is known can be removed. */
const hasShotMap = ({
  isShot,
  shotLocationX,
  shotLocationY,
}: StudioDraftEvent): boolean =>
  isShot || shotLocationX !== null || shotLocationY !== null;

export interface SpatialMapsPanelProps {
  event: StudioDraftEvent | null;
  configuration: StudioSportConfiguration;
  onEdit: (
    label: string,
    changes: Partial<StudioDraftEvent>,
    mergeKey: string,
  ) => void;
}

/** Places the selected event on the field and, if it is a shot, on the goal. */
export const SpatialMapsPanel: React.FC<SpatialMapsPanelProps> = ({
  event,
  configuration,
  onEdit,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [chosenMap, setChosenMap] = useState<SpatialMap>("field");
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
          {map === "field" ? (
            <InteractivePlayground
              playground={configuration.playground}
              locationX={event.locationX}
              locationY={event.locationY}
              onLocationSelect={(x, y) =>
                onEdit("Field location", assignLocation(x, y), "field")
              }
            />
          ) : (
            <InteractiveShotMap
              shotMap={configuration.shotMap}
              shotLocationX={event.shotLocationX}
              shotLocationY={event.shotLocationY}
              onShotLocationSelect={(x, y) =>
                onEdit("Shot location", assignShotLocation(x, y), "goal")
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

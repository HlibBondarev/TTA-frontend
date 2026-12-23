import React from "react";
import type { CapColor } from "../types/studioEngineTypes";
import { StudioSelect } from "./StudioControls";

const OPTIONS: readonly { value: CapColor | ""; label: string }[] = [
  { value: "", label: "Auto" },
  { value: "white", label: "White" },
  { value: "blue", label: "Blue" },
];

export interface CapColorHintSelectProps {
  value: CapColor | null;
  disabled?: boolean;
  onChange: (color: CapColor | null) => void;
}

/** Lets the user tell which cap color the home team wears. */
export const CapColorHintSelect: React.FC<CapColorHintSelectProps> = ({
  value,
  disabled,
  onChange,
}) => (
  <StudioSelect
    label="Home cap color"
    value={value ?? ""}
    options={OPTIONS}
    disabled={disabled}
    onChange={(next) =>
      onChange(next === "white" || next === "blue" ? next : null)
    }
  />
);

import React from "react";
import type { StudioProject } from "../types/studioEngineTypes";
import {
  describeStep,
  STUDIO_STEPS,
  type StudioStepId,
} from "../utils/studioSteps";

export interface StudioStepperProps {
  project: StudioProject;
  activeStep: StudioStepId;
  onSelect: (step: StudioStepId) => void;
}

/** Navigation between the four stages of an open project. */
export const StudioStepper: React.FC<StudioStepperProps> = ({
  project,
  activeStep,
  onSelect,
}) => (
  <nav aria-label="Project steps">
    <ol className="grid grid-cols-4 gap-3">
      {STUDIO_STEPS.map(({ id, title }, index) => {
        const isActive = id === activeStep;
        return (
          <li key={id}>
            <button
              type="button"
              aria-current={isActive ? "step" : undefined}
              onClick={() => onSelect(id)}
              className={`h-full w-full cursor-pointer rounded-2xl border p-3 text-left transition-colors ${
                isActive
                  ? "border-amber-500 bg-amber-950/40"
                  : "border-gray-800 bg-gray-900 hover:border-gray-600"
              }`}
            >
              <span className="block text-xs font-black text-gray-100">
                {`${index + 1}. ${title}`}
              </span>
              <span className="mt-1 block text-[11px] text-gray-400">
                {describeStep(id, project)}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  </nav>
);

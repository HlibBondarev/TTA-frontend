import { createContext, useContext } from "react";

/** Question of a destructive action; the action runs only after the user confirms it. */
export interface ConfirmRequest {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
}

export type RequestConfirmation = (request: ConfirmRequest) => void;

export const StudioConfirmContext = createContext<RequestConfirmation | null>(
  null,
);

/** Returns the function that opens the shared confirmation dialog of Match Studio. */
export const useStudioConfirm = (): RequestConfirmation => {
  const requestConfirmation = useContext(StudioConfirmContext);
  if (!requestConfirmation) {
    throw new Error("useStudioConfirm needs a StudioConfirmProvider.");
  }
  return requestConfirmation;
};

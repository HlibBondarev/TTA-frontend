import { createContext, useContext, type ReactNode } from "react";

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

/** Renders a dialog, which gets the function that closes it. */
export type DialogRenderer = (close: () => void) => ReactNode;

export const StudioDialogContext = createContext<
  ((render: DialogRenderer) => void) | null
>(null);

/**
 * Returns the function that opens a dialog of its own next to the whole workspace, which is inert
 * until the dialog closes. The dialog keeps what it was opened with, so it shows no later changes
 * unless it follows them with `useLiveValue`.
 */
export const useStudioDialog = (): ((render: DialogRenderer) => void) => {
  const openDialog = useContext(StudioDialogContext);
  if (!openDialog) {
    throw new Error("useStudioDialog needs a StudioConfirmProvider.");
  }
  return openDialog;
};

/** Returns the function that opens the shared confirmation dialog of Match Studio. */
export const useStudioConfirm = (): RequestConfirmation => {
  const requestConfirmation = useContext(StudioConfirmContext);
  if (!requestConfirmation) {
    throw new Error("useStudioConfirm needs a StudioConfirmProvider.");
  }
  return requestConfirmation;
};

import React, { useCallback, useState } from "react";
import { ModalDialog } from "../../matches/components/ModalDialog";
import {
  StudioConfirmContext,
  StudioDialogContext,
  type ConfirmRequest,
  type DialogRenderer,
} from "../hooks/studioConfirmContext";
import { StudioButton } from "./StudioControls";

const TITLE_ID = "studio-confirm-title";

/**
 * Renders the dialogs of Match Studio next to the whole workspace, so everything behind them is
 * inert while one is open: the confirmation of a destructive action, and those of single steps.
 */
export const StudioConfirmProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const [dialog, setDialog] = useState<{ render: DialogRenderer } | null>(null);
  const isOpen = request !== null;

  const close = () => setRequest(null);
  const confirm = () => {
    close();
    request?.onConfirm();
  };

  const openDialog = useCallback(
    (render: DialogRenderer) => setDialog({ render }),
    [],
  );
  const closeDialog = useCallback(() => setDialog(null), []);

  return (
    <StudioConfirmContext value={setRequest}>
      <StudioDialogContext value={openDialog}>
        <div inert={isOpen || dialog !== null}>{children}</div>
      </StudioDialogContext>
      {dialog?.render(closeDialog)}
      <ModalDialog
        isOpen={isOpen}
        onClose={close}
        titleId={TITLE_ID}
        title={request?.title ?? ""}
        titleClassName="text-red-400"
      >
        <p className="text-xs leading-relaxed text-gray-300">
          {request?.message}
        </p>
        <div className="flex justify-end gap-2">
          <StudioButton onClick={close}>Cancel</StudioButton>
          <StudioButton variant="danger" onClick={confirm}>
            {request?.confirmLabel}
          </StudioButton>
        </div>
      </ModalDialog>
    </StudioConfirmContext>
  );
};

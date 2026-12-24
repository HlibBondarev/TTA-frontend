import React, { useState } from "react";
import { ModalDialog } from "../../matches/components/ModalDialog";
import {
  StudioConfirmContext,
  type ConfirmRequest,
} from "../hooks/studioConfirmContext";
import { StudioButton } from "./StudioControls";

const TITLE_ID = "studio-confirm-title";

/**
 * Renders the one confirmation dialog of Match Studio next to the whole workspace, so everything
 * behind it is inert while a question is open.
 */
export const StudioConfirmProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const isOpen = request !== null;

  const close = () => setRequest(null);
  const confirm = () => {
    close();
    request?.onConfirm();
  };

  return (
    <StudioConfirmContext value={setRequest}>
      <div inert={isOpen}>{children}</div>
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

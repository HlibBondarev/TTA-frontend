import React from "react";
import type { EngineConnectionStatus } from "../hooks/useStudioConnection";
import { StudioButton } from "./StudioControls";

const STATUS_VIEWS: Readonly<
  Record<EngineConnectionStatus, { label: string; tone: string }>
> = {
  checking: { label: "Checking…", tone: "border-gray-600 text-gray-300" },
  connected: { label: "Connected", tone: "border-emerald-600 text-emerald-300" },
  auth_error: { label: "Auth Error", tone: "border-amber-600 text-amber-300" },
  disconnected: { label: "Disconnected", tone: "border-red-600 text-red-300" },
};

export interface ConnectionStatusPillProps {
  status: EngineConnectionStatus;
  message: string;
}

export const ConnectionStatusPill: React.FC<ConnectionStatusPillProps> = ({
  status,
  message,
}) => {
  const { label, tone } = STATUS_VIEWS[status];
  return (
    <output
      title={message}
      aria-label="Local engine status"
      className={`rounded-full border bg-gray-900 px-3 py-1 text-[11px] font-bold ${tone}`}
    >
      {label}
    </output>
  );
};

export interface StudioHeaderProps extends ConnectionStatusPillProps {
  onBackToMenu: () => void;
  onOpenSettings: () => void;
}

export const StudioHeader: React.FC<StudioHeaderProps> = ({
  status,
  message,
  onBackToMenu,
  onOpenSettings,
}) => (
  <header className="flex items-center justify-between gap-4 rounded-2xl border border-gray-800 bg-gray-900 px-4 py-3">
    <div className="flex items-center gap-4">
      <StudioButton onClick={onBackToMenu}>← Back to Menu</StudioButton>
      <h1 className="text-base font-black uppercase tracking-wider text-amber-400">
        Match Studio
      </h1>
    </div>
    <div className="flex items-center gap-3">
      <ConnectionStatusPill status={status} message={message} />
      <StudioButton onClick={onOpenSettings}>Engine Settings</StudioButton>
    </div>
  </header>
);


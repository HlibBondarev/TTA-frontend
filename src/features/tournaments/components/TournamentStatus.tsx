import React from "react";

export interface StatusMessageProps {
  message: string;
}

export interface ErrorStateProps extends StatusMessageProps {
  onRetry: () => void;
}

export const LoadingState: React.FC<StatusMessageProps> = ({ message }) => (
  <p
    role="status"
    className="p-3 text-xs text-gray-400 text-center bg-gray-900 border border-gray-800 rounded-xl"
  >
    {message}
  </p>
);

export const EmptyState: React.FC<StatusMessageProps> = ({ message }) => (
  <p className="p-3 text-xs text-gray-500 text-center bg-gray-900 border border-gray-800 rounded-xl">
    {message}
  </p>
);

export const ErrorState: React.FC<ErrorStateProps> = ({ message, onRetry }) => (
  <div
    role="alert"
    className="p-3 flex items-center justify-between gap-2 text-xs bg-red-950/50 border border-red-800 text-red-200 rounded-xl"
  >
    <span>{message}</span>
    <button
      type="button"
      onClick={onRetry}
      className="shrink-0 px-3 py-1 bg-red-900 hover:bg-red-800 text-red-100 font-bold uppercase text-[10px] rounded-lg transition-colors cursor-pointer"
    >
      Retry
    </button>
  </div>
);

export const OrganizerBadge: React.FC = () => (
  <span className="inline-block px-2 py-0.5 text-[10px] uppercase font-bold bg-amber-900/70 text-amber-200 border border-amber-700/60 rounded">
    Organizer
  </span>
);

export const UnfinishedMatchNotice: React.FC<StatusMessageProps> = ({
  message,
}) => (
  <section
    aria-label="Unfinished match notice"
    className="p-3 text-[11px] leading-relaxed bg-amber-950/40 border border-amber-600/60 text-amber-100 rounded-xl"
  >
    {message}
  </section>
);

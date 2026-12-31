import React from "react";

/** Buttons, links and messages of the clip players. */

const CONTROL_CLASS =
  "rounded-lg border px-2.5 py-1.5 text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-white";
const SECONDARY_CLASS =
  "border-gray-700 bg-gray-800 text-gray-200 hover:bg-gray-700";
const PRIMARY_CLASS =
  "border-indigo-500 bg-indigo-600 text-white hover:bg-indigo-500";

interface ClipButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  isPrimary?: boolean;
}

export const ClipButton: React.FC<ClipButtonProps> = ({
  isPrimary = false,
  className = "",
  children,
  ...buttonProps
}) => (
  <button
    type="button"
    {...buttonProps}
    className={`${CONTROL_CLASS} ${isPrimary ? PRIMARY_CLASS : SECONDARY_CLASS} ${className}`}
  >
    {children}
  </button>
);

/** Opens the video outside of the app, which stays unknown to the other site. */
export const ClipLink: React.FC<{ href: string; children: string }> = ({
  href,
  children,
}) => (
  <a
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    className={`${CONTROL_CLASS} ${SECONDARY_CLASS}`}
  >
    {children}
  </a>
);

interface ClipNoticeProps {
  children: React.ReactNode;
  actions: React.ReactNode;
}

/** Explains why a clip cannot be played and what can be done about it. */
export const ClipNotice: React.FC<ClipNoticeProps> = ({
  children,
  actions,
}) => (
  <div
    role="alert"
    className="space-y-2 rounded-xl border border-amber-700 bg-amber-950/50 p-3 text-xs leading-relaxed text-amber-100"
  >
    <div className="space-y-1">{children}</div>
    <div className="flex flex-wrap gap-2">{actions}</div>
  </div>
);

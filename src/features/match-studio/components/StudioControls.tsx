import React, { useId } from "react";

type ButtonVariant = "primary" | "secondary" | "danger";
export type StudioTone = "neutral" | "info" | "success" | "warning" | "error";

const BUTTON_CLASSES: Readonly<Record<ButtonVariant, string>> = {
  primary: "bg-amber-600 enabled:hover:bg-amber-500 text-white border-amber-500",
  secondary:
    "bg-gray-800 enabled:hover:bg-gray-700 text-gray-200 border-gray-700",
  danger: "bg-red-950 enabled:hover:bg-red-900 text-red-200 border-red-800",
};

const TONE_CLASSES: Readonly<Record<StudioTone, string>> = {
  neutral: "bg-gray-800 text-gray-300 border-gray-700",
  info: "bg-sky-950/60 text-sky-200 border-sky-800",
  success: "bg-emerald-950/60 text-emerald-200 border-emerald-800",
  warning: "bg-amber-950/50 text-amber-100 border-amber-700",
  error: "bg-red-950/50 text-red-200 border-red-800",
};

/** Look of every text input and select of Match Studio. */
export const FIELD_CLASS =
  "w-full rounded-lg border border-gray-700 bg-gray-950 px-2 py-1.5 text-xs text-gray-100 disabled:opacity-50";

interface StudioKeycapProps {
  /** Label of the key. */
  children: string;
  /** Set where the shortcut is also announced in another way, e.g. on a button. */
  isDecorative?: boolean;
}

/** Key of a keyboard shortcut. */
export const StudioKeycap: React.FC<StudioKeycapProps> = ({
  children,
  isDecorative = false,
}) => (
  <kbd
    aria-hidden={isDecorative || undefined}
    className="inline-flex h-4 min-w-4 items-center justify-center rounded border border-b-2 border-gray-500 bg-gray-950 px-1 font-mono text-[10px] font-bold leading-none text-gray-100"
  >
    {children}
  </kbd>
);

interface StudioButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  /** Key that does the same; it is shown beside the label. */
  shortcut?: string;
}

export const StudioButton: React.FC<StudioButtonProps> = ({
  variant = "secondary",
  className = "",
  shortcut,
  children,
  ...buttonProps
}) => (
  <button
    type="button"
    aria-keyshortcuts={shortcut}
    {...buttonProps}
    className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors enabled:cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${BUTTON_CLASSES[variant]} ${className}`}
  >
    {children}
    {shortcut && (
      <>
        {" "}
        <StudioKeycap isDecorative>{shortcut}</StudioKeycap>
      </>
    )}
  </button>
);

interface StudioBadgeProps {
  tone?: StudioTone;
  /** Explains a short label. */
  title?: string;
  children: React.ReactNode;
}

export const StudioBadge: React.FC<StudioBadgeProps> = ({
  tone = "neutral",
  title,
  children,
}) => (
  <span
    title={title}
    className={`inline-block whitespace-nowrap rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${TONE_CLASSES[tone]}`}
  >
    {children}
  </span>
);

interface StudioNoticeProps {
  tone: StudioTone;
  children: React.ReactNode;
  actions?: React.ReactNode;
}

/** Message box; errors are announced at once, other messages politely. */
export const StudioNotice: React.FC<StudioNoticeProps> = ({
  tone,
  children,
  actions,
}) => {
  const className = `flex items-center justify-between gap-3 rounded-xl border p-3 text-xs leading-relaxed ${TONE_CLASSES[tone]}`;
  const content = (
    <>
      <span>{children}</span>
      {actions && <span className="flex shrink-0 gap-2">{actions}</span>}
    </>
  );
  return tone === "error" ? (
    <div role="alert" className={className}>
      {content}
    </div>
  ) : (
    <output className={className}>{content}</output>
  );
};

interface StudioPanelProps {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

export const StudioPanel: React.FC<StudioPanelProps> = ({
  title,
  description,
  actions,
  children,
}) => {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className="space-y-3 rounded-2xl border border-gray-800 bg-gray-900/60 p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id={titleId}
            className="text-sm font-black uppercase tracking-wide text-gray-100"
          >
            {title}
          </h2>
          {description && (
            <p className="mt-0.5 text-[11px] text-gray-400">{description}</p>
          )}
        </div>
        {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
};

interface SelectOption {
  value: string;
  label: string;
}

interface StudioSelectProps {
  label: string;
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
}

/** Select with a visible label above it. */
export const StudioSelect: React.FC<StudioSelectProps> = ({
  label,
  value,
  options,
  onChange,
  disabled = false,
}) => {
  const selectId = useId();
  return (
    <div className="space-y-1">
      <label
        htmlFor={selectId}
        className="block text-[11px] font-semibold text-gray-400"
      >
        {label}
      </label>
      <select
        id={selectId}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className={FIELD_CLASS}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
};

interface ToggleOption<T extends string> {
  value: T;
  label: string;
  isDisabled?: boolean;
}

interface StudioToggleGroupProps<T extends string> {
  /** Names the group for screen readers. */
  label: string;
  options: readonly ToggleOption<T>[];
  value: T;
  onChange: (value: T) => void;
}

/** Buttons of which exactly one is active: tabs and filters. */
export const StudioToggleGroup = <T extends string>({
  label,
  options,
  value,
  onChange,
}: StudioToggleGroupProps<T>): React.ReactElement => (
  <fieldset className="flex flex-wrap gap-1">
    <legend className="sr-only">{label}</legend>
    {options.map((option) => {
      const isActive = option.value === value;
      return (
        <StudioButton
          key={option.value}
          variant={isActive ? "primary" : "secondary"}
          aria-pressed={isActive}
          disabled={option.isDisabled}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </StudioButton>
      );
    })}
  </fieldset>
);

/** Header cell of the data tables. */
export const HeaderCell: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => (
  <th
    scope="col"
    className="whitespace-nowrap px-2 py-1.5 text-left text-[10px] font-bold uppercase text-gray-400"
  >
    {children}
  </th>
);

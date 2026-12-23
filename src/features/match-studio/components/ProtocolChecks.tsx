import React from "react";
import type {
  ProtocolChecksumName,
  ProtocolChecksumResult,
  ProtocolValidationIssue,
  ProtocolValidationReport,
} from "../types/studioEngineTypes";
import { PROTOCOL_CHECKSUMS } from "../utils/protocolConstants";
import { StudioBadge } from "./StudioControls";

const formatCounts = ({
  passed,
  errorCount,
  warningCount,
}: ProtocolChecksumResult): string => {
  const warnings = warningCount > 0 ? [`${warningCount} warning(s)`] : [];
  return [passed ? "Passed" : `${errorCount} error(s)`, ...warnings].join(", ");
};

export interface ChecksumCardsProps {
  checksums: readonly ProtocolChecksumResult[];
  selected: ProtocolChecksumName | null;
  onToggle: (name: ProtocolChecksumName) => void;
}

/** The four live checksums; a card filters the issue list to its own problems. */
export const ChecksumCards: React.FC<ChecksumCardsProps> = ({
  checksums,
  selected,
  onToggle,
}) => (
  <div className="grid grid-cols-4 gap-3">
    {PROTOCOL_CHECKSUMS.map(({ name, label, description }) => {
      const result = checksums.find((checksum) => checksum.name === name);
      if (!result) return null;
      const tone = result.passed
        ? "border-emerald-800 bg-emerald-950/40"
        : "border-red-800 bg-red-950/40";
      return (
        <button
          key={name}
          type="button"
          aria-pressed={selected === name}
          onClick={() => onToggle(name)}
          className={`cursor-pointer rounded-xl border p-3 text-left aria-pressed:ring-2 aria-pressed:ring-amber-500 ${tone}`}
        >
          <span className="block text-xs font-black text-gray-100">
            {label}
          </span>
          <span className="block text-xs font-bold text-gray-200">
            {formatCounts(result)}
          </span>
          <span className="mt-1 block text-[11px] text-gray-400">
            {description}
          </span>
        </button>
      );
    })}
  </div>
);

/** Messages are unique within a checksum, so they identify an issue across re-validations. */
export const IssueItem: React.FC<{
  issue: ProtocolValidationIssue;
  isSelected: boolean;
  onSelect: (issue: ProtocolValidationIssue) => void;
}> = ({ issue, isSelected, onSelect }) => {
  const content = (
    <>
      <StudioBadge tone={issue.severity}>{issue.severity}</StudioBadge>
      <span>{issue.message}</span>
    </>
  );
  const className =
    "flex w-full items-start gap-2 rounded-lg px-2 py-1 text-left text-xs text-gray-200";
  // An issue of the result table names no row to go to.
  return issue.rowIndexes.length === 0 ? (
    <span className={className}>{content}</span>
  ) : (
    <button
      type="button"
      aria-pressed={isSelected}
      onClick={() => onSelect(issue)}
      className={`${className} cursor-pointer hover:bg-gray-800 aria-pressed:bg-amber-950`}
    >
      {content}
    </button>
  );
};

export interface ProtocolIssueListProps {
  validation: ProtocolValidationReport;
  checksum: ProtocolChecksumName | null;
  selectedMessage: string | null;
  onSelect: (issue: ProtocolValidationIssue) => void;
}

/** Problems found on the sheet; choosing one shows its rows in the table. */
export const ProtocolIssueList: React.FC<ProtocolIssueListProps> = ({
  validation,
  checksum,
  selectedMessage,
  onSelect,
}) => {
  const issues = validation.issues.filter(
    (issue) => checksum === null || issue.checksum === checksum,
  );
  return (
    <section aria-label="Protocol issues" className="space-y-1">
      <p className="text-xs font-bold text-gray-200">
        {`${validation.errorCount} error(s), ${validation.warningCount} warning(s)`}
      </p>
      {issues.length === 0 ? (
        <p className="text-xs text-emerald-300">No issues here.</p>
      ) : (
        <ul className="max-h-56 space-y-1 overflow-y-auto rounded-xl border border-gray-800 p-2">
          {issues.map((issue) => (
            <li key={`${issue.checksum}-${issue.code}-${issue.message}`}>
              <IssueItem
                issue={issue}
                isSelected={issue.message === selectedMessage}
                onSelect={onSelect}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

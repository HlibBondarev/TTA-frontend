import React, { useRef, useState } from "react";
import { EmptyState } from "../../tournaments/components/TournamentStatus";
import { useStudioConfirm } from "../hooks/studioConfirmContext";
import type { UseProtocolScannerResult } from "../hooks/useProtocolScanner";
import type {
  ProtocolChecksumName,
  ProtocolParseResponse,
  ProtocolValidationIssue,
  StudioSnapshot,
} from "../types/studioEngineTypes";
import {
  confirmCapColors,
  swapCapColors,
} from "../utils/protocolChecksumUtils";
import {
  deleteProtocolRow,
  insertProtocolRow,
  updateProtocolRow,
} from "../utils/protocolEditUtils";
import { formatGeminiUsage } from "../utils/studioFormatUtils";
import { ChecksumCards, ProtocolIssueList } from "./ProtocolChecks";
import { ProtocolEventsTable } from "./ProtocolEventsTable";
import { ProtocolScanForm } from "./ProtocolScanForm";
import {
  CapColorBanner,
  RosterHintsBanner,
  ScoreSummaryTable,
} from "./ProtocolSummary";
import { StudioButton, StudioPanel } from "./StudioControls";

interface ProtocolReviewProps {
  protocol: ProtocolParseResponse;
  snapshot: StudioSnapshot;
  /** Whether a running scan is about to replace the protocol with all corrections. */
  isLocked: boolean;
  onChange: (protocol: ProtocolParseResponse) => void;
}

/** Verification of a scanned protocol; every change re-validates it in the browser. */
const ProtocolReview: React.FC<ProtocolReviewProps> = ({
  protocol,
  snapshot,
  isLocked,
  onChange,
}) => {
  const reviewRef = useRef<HTMLDivElement>(null);
  const [checksum, setChecksum] = useState<ProtocolChecksumName | null>(null);
  const [selectedMessage, setSelectedMessage] = useState<string | null>(null);
  const { validation, events } = protocol;
  // A corrected issue disappears from the report, and its highlight with it.
  const selectedIssue = validation.issues.find(
    ({ message }) => message === selectedMessage,
  );

  const showIssue = ({ message, rowIndexes }: ProtocolValidationIssue) => {
    setSelectedMessage(message);
    reviewRef.current
      ?.querySelector(`[data-row-index="${rowIndexes[0]}"]`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  return (
    <div ref={reviewRef} className="space-y-3">
      <CapColorBanner
        mapping={protocol.capColorMapping}
        snapshot={snapshot}
        isLocked={isLocked}
        onSwap={() => onChange(swapCapColors(protocol, snapshot))}
        onConfirm={() => onChange(confirmCapColors(protocol, snapshot))}
      />
      <ScoreSummaryTable protocol={protocol} snapshot={snapshot} />
      <ChecksumCards
        checksums={validation.checksums}
        selected={checksum}
        onToggle={(name) => setChecksum(checksum === name ? null : name)}
      />
      <ProtocolIssueList
        validation={validation}
        checksum={checksum}
        selectedMessage={selectedMessage}
        onSelect={showIssue}
      />
      <RosterHintsBanner
        hints={protocol.unplacedRosterHints}
        snapshot={snapshot}
      />
      <ProtocolEventsTable
        events={events}
        snapshot={snapshot}
        highlightedRows={new Set(selectedIssue?.rowIndexes)}
        isLocked={isLocked}
        onChangeRow={(rowIndex, changes) =>
          onChange(updateProtocolRow(protocol, snapshot, rowIndex, changes))
        }
        onInsertRow={(position) =>
          onChange(insertProtocolRow(protocol, snapshot, position))
        }
        onDeleteRow={(rowIndex) =>
          onChange(deleteProtocolRow(protocol, snapshot, rowIndex))
        }
      />
    </div>
  );
};

export interface ProtocolPanelProps {
  protocol: ProtocolParseResponse | null;
  snapshot: StudioSnapshot;
  scanner: UseProtocolScannerResult;
  onChange: (protocol: ProtocolParseResponse | null) => void;
}

/** Scans the paper protocol of the match and lets the user verify and correct it. */
export const ProtocolPanel: React.FC<ProtocolPanelProps> = ({
  protocol,
  snapshot,
  scanner,
  onChange,
}) => {
  const confirm = useStudioConfirm();

  const requestScan = () => {
    if (!protocol) {
      void scanner.scan();
      return;
    }
    confirm({
      title: "Replace Protocol",
      message:
        "A new scan replaces the current protocol with all corrections made to it.",
      confirmLabel: "Scan Again",
      onConfirm: () => void scanner.scan(),
    });
  };

  const requestClear = () =>
    confirm({
      title: "Clear Protocol",
      message:
        "Remove the scanned protocol with all corrections made to it from the project?",
      confirmLabel: "Clear Protocol",
      onConfirm: () => onChange(null),
    });

  return (
    <StudioPanel
      title="Paper Protocol"
      description={
        protocol
          ? `Scan: ${formatGeminiUsage(protocol.geminiUsage)}`
          : "Scan the FWP Ukraine scoresheet with Gemini and verify the result."
      }
      actions={
        protocol && (
          <StudioButton
            variant="danger"
            disabled={scanner.isScanning}
            onClick={requestClear}
          >
            Clear Protocol
          </StudioButton>
        )
      }
    >
      <ProtocolScanForm scanner={scanner} onScan={requestScan} />
      {protocol ? (
        <ProtocolReview
          protocol={protocol}
          snapshot={snapshot}
          isLocked={scanner.isScanning}
          onChange={onChange}
        />
      ) : (
        <EmptyState message="No protocol yet. It is optional, but it makes the analysis more reliable." />
      )}
    </StudioPanel>
  );
};

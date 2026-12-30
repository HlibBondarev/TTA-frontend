import React, { useSyncExternalStore } from "react";
import type {
  PublishMatchStudioRequest,
  PublishMatchStudioResponse,
} from "../../../services/studioBackendService";
import { ModalDialog } from "../../matches/components/ModalDialog";
import type { LiveValue } from "../hooks/useLiveValue";
import { useMatchPublish } from "../hooks/useMatchPublish";
import type { StudioProject } from "../types/studioEngineTypes";
import type { PublishIssue } from "../utils/publishReadinessUtils";
import { getPublishedTeams } from "../utils/publishRequestUtils";
import { StudioButton, StudioNotice } from "./StudioControls";

const TITLE_ID = "studio-publish-title";
const KEPT_VALUE = "as stored in TTA";
const CONFIRM_LABEL = "Replace and Publish";

/** What the request contains, line by line. */
const describeRequest = (
  request: PublishMatchStudioRequest,
): readonly (readonly [string, string])[] => {
  const { homeScore, guestScore, temperature } = request;
  const teamCount = request.teamIds?.length ?? 1;
  const anchorCount = request.anchors?.length ?? 0;
  return [
    ["Events", String(request.events?.length ?? 0)],
    [
      "Time anchors",
      teamCount > 1
        ? `${anchorCount} (${anchorCount / teamCount} for each team)`
        : String(anchorCount),
    ],
    ["Stays in the water", String(request.presences?.length ?? 0)],
    [
      "Final score",
      typeof homeScore === "number" && typeof guestScore === "number"
        ? `${homeScore}:${guestScore}`
        : KEPT_VALUE,
    ],
    [
      "Temperature",
      typeof temperature === "number" ? `${temperature} °C` : KEPT_VALUE,
    ],
    ["Review video URL", request.reviewVideoUrl ?? KEPT_VALUE],
    [
      "Clean time",
      request.normalizeTime ? "computed from the time anchors" : "not computed",
    ],
  ];
};

interface SessionExpiredNoticeProps {
  /** Whether a reload of the page would bring the edits of the review back. */
  isReviewStored: boolean;
}

/**
 * Tells how to sign in again without losing the review. The sign-in is kept in the memory of a tab,
 * so another tab cannot be relied on to renew the one of this tab.
 */
const SessionExpiredNotice: React.FC<SessionExpiredNoticeProps> = ({
  isReviewStored,
}) => (
  <StudioNotice tone="error">
    <strong className="block">Your TTA sign-in has expired (401).</strong>
    {isReviewStored
      ? `Nothing was published. All your final review edits are safely saved in this browser (localStorage). Reload this page to sign in again, or open TTA in a new tab, sign in and open this project there. Then choose "${CONFIRM_LABEL}" once more.`
      : "Nothing was published, and this browser does not hold the final review edits of this tab. Do not reload or close this tab while you still need them: reloading to sign in again discards these unsaved edits. Signing in in another tab may not renew the sign-in of this one."}
  </StudioNotice>
);

export interface PublishDialogProps {
  project: StudioProject;
  request: PublishMatchStudioRequest;
  /** Things that may be wrong but do not prevent publishing. */
  warnings: readonly PublishIssue[];
  /** `ReviewEditor.isStored`, which another tab can change while the dialog is open. */
  isReviewStored: LiveValue<boolean>;
  onPublished: (response: PublishMatchStudioResponse) => void;
  onClose: () => void;
}

/** Asks for a last confirmation, publishes the match and shows why that failed. */
export const PublishDialog: React.FC<PublishDialogProps> = ({
  project,
  request,
  warnings,
  isReviewStored,
  onPublished,
  onClose,
}) => {
  const teamNames = getPublishedTeams(project)
    .map(({ name }) => name)
    .join(" and ");
  const isStoredNow = useSyncExternalStore(
    isReviewStored.subscribe,
    isReviewStored.getSnapshot,
  );
  const { isPublishing, errorMessages, isSessionExpired, publish } =
    useMatchPublish(project.matchId, request, (response) => {
      onPublished(response);
      onClose();
    });
  /** The answer tells whether the match was published, so the dialog waits for it. */
  const close = () => {
    if (!isPublishing) onClose();
  };

  return (
    <ModalDialog
      isOpen
      onClose={close}
      titleId={TITLE_ID}
      title="Publish Match to TTA"
      titleClassName="text-amber-400"
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-3 overflow-y-auto text-xs leading-relaxed text-gray-300">
        <p>
          {`All events, time anchors and stays in the water that TTA has stored for ${teamNames} in this match will be replaced at once.`}
        </p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          {describeRequest(request).map(([name, value]) => (
            <React.Fragment key={name}>
              <dt className="text-gray-400">{name}</dt>
              <dd className="truncate font-bold text-gray-100">{value}</dd>
            </React.Fragment>
          ))}
        </dl>
        {warnings.length > 0 && (
          <ul
            aria-label="Warnings"
            className="list-disc space-y-0.5 pl-4 text-amber-200"
          >
            {warnings.map(({ message }) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        )}
        {isSessionExpired && (
          <SessionExpiredNotice isReviewStored={isStoredNow} />
        )}
        {errorMessages.length > 0 && (
          <StudioNotice tone="error">{errorMessages.join(" ")}</StudioNotice>
        )}
      </div>
      <div className="flex justify-end gap-2">
        <StudioButton disabled={isPublishing} onClick={close}>
          Cancel
        </StudioButton>
        <StudioButton
          variant="primary"
          disabled={isPublishing}
          onClick={() => void publish()}
        >
          {isPublishing ? "Publishing…" : CONFIRM_LABEL}
        </StudioButton>
      </div>
    </ModalDialog>
  );
};

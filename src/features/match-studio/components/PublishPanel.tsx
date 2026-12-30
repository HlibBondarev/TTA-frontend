import React, { useId, useState } from "react";
import type { PublishMatchStudioResponse } from "../../../services/studioBackendService";
import { MatchReportModal } from "../../matches/components/MatchReportModal";
import { buildStudioReviewVideoUrl } from "../../reports/utils/videoClipUrlUtils";
import { useStudioDialog } from "../hooks/studioConfirmContext";
import type { FinalReview } from "../hooks/useFinalReview";
import { useLiveValue } from "../hooks/useLiveValue";
import { usePublishReadiness, type DraftStatus } from "../hooks/useMatchPublish";
import type { ReviewEditor } from "../hooks/useReviewEdits";
import type { UseStudioProjectResult } from "../hooks/useStudioProject";
import type { StudioProject } from "../types/studioEngineTypes";
import type { PublishIssue } from "../utils/publishReadinessUtils";
import {
  buildPublishMatchStudioRequest,
  getPresencesFingerprint,
  getPublishConfirmation,
  getPublishedTeams,
  parseMatchFields,
  type PublishConfirmation,
  type PublishedTeam,
} from "../utils/publishRequestUtils";
import { editMatchFields, type MatchFields } from "../utils/reviewEditUtils";
import { loadStudioConnection } from "../utils/studioConnectionStorage";
import { PublishDialog } from "./PublishDialog";
import {
  FIELD_CLASS,
  StudioButton,
  StudioNotice,
  StudioPanel,
} from "./StudioControls";

type TextFieldName = Exclude<keyof MatchFields, "normalizeTime">;

interface MatchFieldProps {
  label: string;
  value: string;
  placeholder?: string;
  isNumber?: boolean;
  /** Button beside the input. */
  action?: React.ReactNode;
  onChange: (value: string) => void;
}

const MatchField: React.FC<MatchFieldProps> = ({
  label,
  value,
  placeholder,
  isNumber = false,
  action,
  onChange,
}) => {
  const inputId = useId();
  return (
    <div className="space-y-1">
      <label
        htmlFor={inputId}
        className="block text-[11px] font-semibold text-gray-400"
      >
        {label}
      </label>
      <div className="flex gap-2">
        <input
          id={inputId}
          type="text"
          inputMode={isNumber ? "decimal" : "url"}
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
          className={FIELD_CLASS}
        />
        {action}
      </div>
    </div>
  );
};

interface MatchFormProps {
  project: StudioProject;
  fields: MatchFields;
  onChange: (label: string, changes: Partial<MatchFields>) => void;
}

/** Fields of the match that are published together with its events. */
const MatchForm: React.FC<MatchFormProps> = ({ project, fields, onChange }) => {
  const normalizeId = useId();
  const { teams } = project.studioSnapshot;
  const labels: Readonly<Record<TextFieldName, string>> = {
    homeScore: `Home Score (${teams.home.name})`,
    guestScore: `Guest Score (${teams.guest.name})`,
    temperature: "Temperature (°C)",
    reviewVideoUrl: "Review Video URL",
  };
  const getFieldProps = (name: TextFieldName) => ({
    label: labels[name],
    value: fields[name],
    onChange: (value: string) => onChange(labels[name], { [name]: value }),
  });
  const videoFieldProps = getFieldProps("reviewVideoUrl");
  const fillLocalVideoUrl = () => {
    const url = buildStudioReviewVideoUrl(
      loadStudioConnection().baseUrl,
      project.projectId,
    );
    if (url) videoFieldProps.onChange(url);
  };
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-[1fr_1fr_1fr_3fr] gap-3">
        <MatchField {...getFieldProps("homeScore")} isNumber />
        <MatchField {...getFieldProps("guestScore")} isNumber />
        <MatchField {...getFieldProps("temperature")} isNumber />
        <MatchField
          {...videoFieldProps}
          placeholder="https://"
          action={
            <StudioButton
              className="shrink-0 whitespace-nowrap"
              title="The stitched review video. It plays only in browsers that are connected to this local engine."
              disabled={project.stitchState.status !== "completed"}
              onClick={fillLocalVideoUrl}
            >
              Use Local Engine Video
            </StudioButton>
          }
        />
      </div>
      <div className="flex items-center justify-between gap-4 text-xs text-gray-200">
        <span className="flex items-center gap-2">
          <input
            id={normalizeId}
            type="checkbox"
            checked={fields.normalizeTime}
            onChange={({ target }) =>
              onChange("Normalize clean time", {
                normalizeTime: target.checked,
              })
            }
          />
          <label htmlFor={normalizeId}>Normalize clean time</label>
        </span>
        <span className="text-[11px] text-gray-400">
          TTA keeps what it has for every field that is empty.
        </span>
      </div>
    </div>
  );
};

interface IssueListProps {
  title: string;
  tone: "error" | "warning";
  issues: readonly PublishIssue[];
  onShowEvent: (eventId: string) => void;
  onSaveProject: () => void;
}

const ISSUE_CLASSES: Readonly<Record<IssueListProps["tone"], string>> = {
  error: "border-red-800 bg-red-950/50 text-red-200",
  warning: "border-amber-700 bg-amber-950/50 text-amber-100",
};

const IssueList: React.FC<IssueListProps> = ({
  title,
  tone,
  issues,
  onShowEvent,
  onSaveProject,
}) =>
  issues.length === 0 ? null : (
    <section
      aria-label={title}
      className={`space-y-2 rounded-xl border p-3 text-xs ${ISSUE_CLASSES[tone]}`}
    >
      <h3 className="font-bold">{title}</h3>
      <ul className="space-y-1">
        {issues.map(({ message, eventId, isSolvedBySaving }) => (
          <li
            key={message}
            className="flex items-center justify-between gap-3 leading-relaxed"
          >
            <span>{message}</span>
            {eventId && (
              <StudioButton onClick={() => onShowEvent(eventId)}>
                Go to First Event
              </StudioButton>
            )}
            {isSolvedBySaving && (
              <StudioButton onClick={onSaveProject}>Save Project</StudioButton>
            )}
          </li>
        ))}
      </ul>
    </section>
  );

/** Answer to a published match. */
interface PublishResultData {
  response: PublishMatchStudioResponse;
  confirmation: PublishConfirmation;
}

const listNames = (teams: readonly PublishedTeam[]): string =>
  teams.map(({ name }) => name).join(" and ");

const describeTeams = ({
  confirmed,
  unconfirmed,
}: PublishConfirmation): string => {
  const success = `Published for ${listNames(confirmed)}`;
  if (unconfirmed.length === 0) return success;
  const problem = `TTA has not confirmed ${listNames(unconfirmed)}`;
  return confirmed.length === 0 ? problem : `${success}, but ${problem}`;
};

const describeCleanTime = ({
  confirmed,
  normalized,
}: PublishConfirmation): string => {
  if (normalized.length === 0) return "clean time not normalized";
  const success = `clean time normalized for ${listNames(normalized)}`;
  const others = confirmed.filter((team) => !normalized.includes(team));
  return others.length === 0
    ? success
    : `${success}, but not for ${listNames(others)}`;
};

const describeResult = ({
  response,
  confirmation,
}: PublishResultData): string => {
  const { homeScore, guestScore } = response;
  return [
    describeTeams(confirmation),
    `${response.syncedEventIds?.length ?? 0} events`,
    `${response.syncedAnchorIds?.length ?? 0} time anchors`,
    `${response.syncedPresenceIds?.length ?? 0} stays in the water`,
    describeCleanTime(confirmation),
    ...(typeof homeScore === "number" && typeof guestScore === "number"
      ? [`final score ${homeScore}:${guestScore}`]
      : []),
  ].join(" · ");
};

const PublishResult: React.FC<{
  project: StudioProject;
  result: PublishResultData;
  onOpenMyMatches: () => void;
}> = ({ project, result, onOpenMyMatches }) => {
  const openDialog = useStudioDialog();
  const { match, sportConfiguration } = project.studioSnapshot;
  const { playground, shotMap } = sportConfiguration;
  const reviewVideoUrl =
    result.response.reviewVideoUrl ?? match.reviewVideoUrl ?? null;
  const { confirmed, unconfirmed } = result.confirmation;
  const isComplete = unconfirmed.length === 0;
  const [team, otherTeam] = confirmed;
  const openReports = () =>
    openDialog((close) => (
      <MatchReportModal
        isOpen
        matchId={project.matchId}
        teamId={team.id}
        teamName={team.name}
        guestTeamId={otherTeam?.id}
        guestTeamName={otherTeam?.name}
        playground={playground}
        shotMap={shotMap}
        reviewVideoUrl={reviewVideoUrl}
        onClose={close}
      />
    ));
  return (
    <StudioNotice
      tone={isComplete ? "success" : "warning"}
      actions={
        <>
          {confirmed.length > 0 && (
            <StudioButton variant="primary" onClick={openReports}>
              View Match Reports
            </StudioButton>
          )}
          <StudioButton onClick={onOpenMyMatches}>
            Go to My Tracked Matches
          </StudioButton>
        </>
      }
    >
      {describeResult(result)}
      {!isComplete && (
        <span className="mt-1 block font-bold">
          TTA may not have the data of every team. Publish the match again.
        </span>
      )}
    </StudioNotice>
  );
};

export interface PublishPanelProps {
  review: FinalReview;
  editor: ReviewEditor;
  project: StudioProject;
  studio: Pick<UseStudioProjectResult, "isDirty" | "pendingAction" | "save">;
  draftState: DraftStatus;
  onShowEvent: (eventId: string) => void;
  onOpenMyMatches: () => void;
}

/** Fifth step: completes the match, checks it and replaces its data in TTA. */
export const PublishPanel: React.FC<PublishPanelProps> = ({
  review,
  editor,
  project,
  studio,
  draftState,
  onShowEvent,
  onOpenMyMatches,
}) => {
  const { draft, matchFields, defaultMatchFields } = review;
  const openDialog = useStudioDialog();
  const isReviewStored = useLiveValue(editor.isStored);
  const { blockers, warnings } = usePublishReadiness(
    review,
    project,
    studio,
    draftState,
  );
  const [result, setResult] = useState<PublishResultData | null>(null);
  const issueActions = {
    onShowEvent,
    onSaveProject: () => void studio.save(),
  };

  const askToPublish = () => {
    const request = buildPublishMatchStudioRequest(
      { project, draft },
      parseMatchFields(matchFields),
    );
    const teams = getPublishedTeams(project);
    const sentReview = {
      content: editor.content,
      presencesFingerprint: getPresencesFingerprint(project),
    };
    const showResult = (response: PublishMatchStudioResponse) => {
      const confirmation = getPublishConfirmation(teams, response);
      setResult({ response, confirmation });
      // What TTA has not confirmed still has to be published.
      if (confirmation.unconfirmed.length === 0) {
        editor.markPublished(sentReview);
      }
    };
    openDialog((close) => (
      <PublishDialog
        project={project}
        request={request}
        warnings={warnings}
        isReviewStored={isReviewStored}
        onPublished={showResult}
        onClose={close}
      />
    ));
  };

  return (
    <StudioPanel
      title="Match Result & Publish"
      description="Replaces everything that TTA has stored for the published teams in this match."
      actions={
        <StudioButton
          variant="primary"
          disabled={blockers.length > 0}
          onClick={askToPublish}
        >
          Publish Match to TTA
        </StudioButton>
      }
    >
      <MatchForm
        project={project}
        fields={matchFields}
        onChange={(label, changes) =>
          editor.edit(
            label,
            (content) => editMatchFields(content, changes, defaultMatchFields),
            label,
          )
        }
      />
      {result && (
        <PublishResult
          project={project}
          result={result}
          onOpenMyMatches={onOpenMyMatches}
        />
      )}
      <IssueList
        {...issueActions}
        title="Solve this before publishing"
        tone="error"
        issues={blockers}
      />
      <IssueList
        {...issueActions}
        title="Check this before publishing"
        tone="warning"
        issues={warnings}
      />
    </StudioPanel>
  );
};

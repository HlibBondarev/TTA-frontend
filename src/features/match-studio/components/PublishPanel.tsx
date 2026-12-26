import React, { useId, useState } from "react";
import type { PublishMatchStudioResponse } from "../../../services/studioBackendService";
import { MatchReportModal } from "../../matches/components/MatchReportModal";
import { useStudioDialog } from "../hooks/studioConfirmContext";
import type { FinalReview } from "../hooks/useFinalReview";
import { usePublishReadiness } from "../hooks/useMatchPublish";
import type { ReviewEditor } from "../hooks/useReviewEdits";
import type { UseStudioProjectResult } from "../hooks/useStudioProject";
import type { StudioProject } from "../types/studioEngineTypes";
import type { PublishIssue } from "../utils/publishReadinessUtils";
import {
  buildPublishMatchStudioRequest,
  getPublishedTeams,
  parseMatchFields,
} from "../utils/publishRequestUtils";
import { editMatchFields, type MatchFields } from "../utils/reviewEditUtils";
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
  onChange: (value: string) => void;
}

const MatchField: React.FC<MatchFieldProps> = ({
  label,
  value,
  placeholder,
  isNumber = false,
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
      <input
        id={inputId}
        type="text"
        inputMode={isNumber ? "decimal" : "url"}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className={FIELD_CLASS}
      />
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
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-[1fr_1fr_1fr_3fr] gap-3">
        <MatchField {...getFieldProps("homeScore")} isNumber />
        <MatchField {...getFieldProps("guestScore")} isNumber />
        <MatchField {...getFieldProps("temperature")} isNumber />
        <MatchField {...getFieldProps("reviewVideoUrl")} placeholder="https://" />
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

const describeResult = (
  response: PublishMatchStudioResponse,
  project: StudioProject,
): string => {
  const { homeScore, guestScore } = response;
  const teams = getPublishedTeams(project);
  const normalizedCount = response.normalizedTeamIds?.length ?? 0;
  return [
    `Published for ${teams.map(({ name }) => name).join(" and ")}`,
    `${response.syncedEventIds?.length ?? 0} events`,
    `${response.syncedAnchorIds?.length ?? 0} time anchors`,
    `${response.syncedPresenceIds?.length ?? 0} stays in the water`,
    `clean time of ${normalizedCount} of ${teams.length} team(s) normalized`,
    ...(typeof homeScore === "number" && typeof guestScore === "number"
      ? [`final score ${homeScore}:${guestScore}`]
      : []),
  ].join(" · ");
};

const PublishResult: React.FC<{
  project: StudioProject;
  response: PublishMatchStudioResponse;
  onOpenMyMatches: () => void;
}> = ({ project, response, onOpenMyMatches }) => {
  const openDialog = useStudioDialog();
  const { playground, shotMap } = project.studioSnapshot.sportConfiguration;
  const [team, otherTeam] = getPublishedTeams(project);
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
        onClose={close}
      />
    ));
  return (
    <StudioNotice
      tone="success"
      actions={
        <>
          <StudioButton variant="primary" onClick={openReports}>
            View Match Reports
          </StudioButton>
          <StudioButton onClick={onOpenMyMatches}>
            Go to My Tracked Matches
          </StudioButton>
        </>
      }
    >
      {describeResult(response, project)}
    </StudioNotice>
  );
};

export interface PublishPanelProps {
  review: FinalReview;
  editor: ReviewEditor;
  project: StudioProject;
  studio: Pick<UseStudioProjectResult, "isDirty" | "pendingAction" | "save">;
  onShowEvent: (eventId: string) => void;
  onOpenMyMatches: () => void;
}

/** Fifth step: completes the match, checks it and replaces its data in TTA. */
export const PublishPanel: React.FC<PublishPanelProps> = ({
  review,
  editor,
  project,
  studio,
  onShowEvent,
  onOpenMyMatches,
}) => {
  const { draft, matchFields, defaultMatchFields } = review;
  const openDialog = useStudioDialog();
  const { blockers, warnings } = usePublishReadiness(review, project, studio);
  const [response, setResponse] = useState<PublishMatchStudioResponse | null>(
    null,
  );
  const issueActions = {
    onShowEvent,
    onSaveProject: () => void studio.save(),
  };

  const askToPublish = () => {
    const request = buildPublishMatchStudioRequest(
      { project, draft },
      parseMatchFields(matchFields),
    );
    openDialog((close) => (
      <PublishDialog
        project={project}
        request={request}
        warnings={warnings}
        onPublished={(result) => {
          setResponse(result);
          editor.markPublished(editor.content);
        }}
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
      {response && (
        <PublishResult
          project={project}
          response={response}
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

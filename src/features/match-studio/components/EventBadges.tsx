import React from "react";
import type {
  StudioDraftEvent,
  StudioEventSource,
} from "../types/studioEngineTypes";
import { REVIEW_REASONS } from "../utils/reviewEditUtils";
import { StudioBadge, type StudioTone } from "./StudioControls";

interface BadgeView {
  label: string;
  tone: StudioTone;
  title?: string;
}

const NEEDS_REVIEW: BadgeView = { label: "Needs Review", tone: "warning" };
const NO_PLAYER: BadgeView = { label: "No Player", tone: "error" };
const TEAM: BadgeView = {
  label: "Team",
  tone: "neutral",
  title: "An event of the whole team. The player only stands for it.",
};
const LEAD_TO_GOAL: BadgeView = { label: "Lead→Goal", tone: "success" };

const SOURCE_BADGES: Readonly<Partial<Record<StudioEventSource, BadgeView>>> = {
  protocol: { label: "Protocol", tone: "info" },
  protocol_mirrored: {
    label: "Mirrored",
    tone: "info",
    title: "A protocol event as the other team sees it.",
  },
};

const REASON_BADGES: Readonly<Partial<Record<string, BadgeView>>> = {
  [REVIEW_REASONS.outsideCoverage]: {
    label: "Outside Video",
    tone: "warning",
    title: "The recording does not show this event of the protocol.",
  },
  [REVIEW_REASONS.interpolatedTime]: {
    label: "Estimated Time",
    tone: "warning",
    title: "The video time was estimated from the clock of the protocol.",
  },
  [REVIEW_REASONS.rosterHint]: {
    label: "Roster Foul",
    tone: "warning",
    title: "It may be a foul that is only marked on the roster of the protocol.",
  },
};

const getBadges = (event: StudioDraftEvent): BadgeView[] =>
  [
    event.needsReview && NEEDS_REVIEW,
    event.matchLineupId === null && NO_PLAYER,
    SOURCE_BADGES[event.source],
    event.isTeamEvent && TEAM,
    event.isLeadToGoal && LEAD_TO_GOAL,
    ...event.reviewReasons.map((reason) => REASON_BADGES[reason]),
  ].filter((badge): badge is BadgeView => typeof badge === "object");

/** Everything about an event that the reviewer should notice. */
export const EventBadges: React.FC<{ event: StudioDraftEvent }> = ({
  event,
}) => (
  <span className="flex flex-wrap gap-1">
    {getBadges(event).map(({ label, tone, title }) => (
      <StudioBadge key={label} tone={tone} title={title}>
        {label}
      </StudioBadge>
    ))}
  </span>
);

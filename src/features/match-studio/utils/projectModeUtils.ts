import type {
  MatchStudioSnapshotResponse,
  StudioProjectCreateRequest,
  StudioProjectMode,
  TeamSide,
} from "../types/studioEngineTypes";
import { SIDE_LABELS } from "./lineupUtils";

/** Team mode of a project; the side is set only in single-team mode. */
export interface ProjectModeChoice {
  mode: StudioProjectMode;
  singleTeamSide: TeamSide | null;
}

/** Sides whose lineup is not empty. */
export const getSidesWithLineup = (
  snapshot: MatchStudioSnapshotResponse,
): TeamSide[] => {
  const sides: TeamSide[] = [];
  if (snapshot.homeLineup?.length) sides.push("home");
  if (snapshot.guestLineup?.length) sides.push("guest");
  return sides;
};

/** Best mode for the available lineups; `null` when neither team has one. */
export const getDefaultMode = (
  sides: readonly TeamSide[],
): ProjectModeChoice | null => {
  if (sides.length === 0) return null;
  return sides.length > 1
    ? { mode: "dual_team", singleTeamSide: null }
    : { mode: "single_team", singleTeamSide: sides[0] };
};

/** The engine needs the snapshot of the .NET backend unchanged. */
export const buildCreateRequest = (
  studioSnapshot: MatchStudioSnapshotResponse,
  { mode, singleTeamSide }: ProjectModeChoice,
): StudioProjectCreateRequest => ({ studioSnapshot, mode, singleTeamSide });

/** Label of a project mode, e.g. "Dual-Team" or "Single-Team (Home)". */
export const formatProjectMode = ({
  mode,
  singleTeamSide,
}: ProjectModeChoice): string => {
  if (mode === "dual_team") return "Dual-Team";
  return singleTeamSide
    ? `Single-Team (${SIDE_LABELS[singleTeamSide]})`
    : "Single-Team";
};

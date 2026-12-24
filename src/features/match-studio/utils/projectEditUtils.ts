import type {
  StudioProject,
  StudioProjectPatchRequest,
  StudioReattributeRequest,
} from "../types/studioEngineTypes";
import { isDeepEqual } from "./deepEqual";

/** Fields of a project that Match Studio edits locally until the user saves them. */
export type StudioProjectEdits = Partial<
  Pick<
    StudioProject,
    | "periodClips"
    | "protocol"
    | "goalkeepersByPeriod"
    | "homeCaptainLineupId"
    | "guestCaptainLineupId"
    | "presences"
  >
>;

type EditableField = keyof StudioProjectEdits;

const filterEdits = (
  edits: StudioProjectEdits,
  isKept: (field: EditableField) => boolean,
): StudioProjectEdits =>
  Object.fromEntries(
    Object.entries(edits).filter(([field]) => isKept(field as EditableField)),
  );

/** Edits whose value differs from the saved project, ready to be sent as a patch. */
export const getChangedFields = (
  project: StudioProject,
  edits: StudioProjectEdits,
): StudioProjectPatchRequest =>
  filterEdits(edits, (field) => !isDeepEqual(edits[field], project[field]));

/** Drops the edits that were just saved; a field edited again in the meantime stays. */
export const dropSavedEdits = (
  edits: StudioProjectEdits,
  saved: StudioProjectPatchRequest,
): StudioProjectEdits =>
  filterEdits(edits, (field) => edits[field] !== saved[field]);

/** Everything about the players that a re-attribution saves and then works with. */
export const getPlayerFields = ({
  presences,
  goalkeepersByPeriod,
  homeCaptainLineupId,
  guestCaptainLineupId,
}: StudioProject): Omit<StudioReattributeRequest, "rescanUnresolvedCrops"> => ({
  presences,
  goalkeepersByPeriod,
  homeCaptainLineupId,
  guestCaptainLineupId,
});

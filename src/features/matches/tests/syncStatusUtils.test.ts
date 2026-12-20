import { describe, it, expect } from "vitest";
import {
  buildSyncBadgeViewModel,
  EMPTY_MATCH_SYNC_STATUS,
  SYNC_BADGE_TITLES,
} from "../utils/syncStatusUtils";
import type { MatchSyncStatus } from "../../../services/syncService";

const status = (overrides: Partial<MatchSyncStatus> = {}): MatchSyncStatus => ({
  ...EMPTY_MATCH_SYNC_STATUS,
  ...overrides,
});

describe("buildSyncBadgeViewModel", () => {
  it("reports an up-to-date, disabled badge when nothing is pending", () => {
    expect(buildSyncBadgeViewModel(status(), true, false)).toEqual({
      canSync: false,
      title: SYNC_BADGE_TITLES.upToDate,
      readyCount: 0,
      inProgressCount: 0,
    });
  });

  it("offers a sync of a single completed period with singular wording", () => {
    expect(
      buildSyncBadgeViewModel(
        status({ readyPeriodNumbers: [1], readyItemCount: 1 }),
        true,
        false,
      ),
    ).toEqual({
      canSync: true,
      title: "Click to sync completed period 1 (1 change).",
      readyCount: 1,
      inProgressCount: 0,
    });
  });

  it("explains why active-period edits cannot be synced yet", () => {
    expect(
      buildSyncBadgeViewModel(
        status({ inProgressItemCount: 1 }),
        true,
        false,
      ),
    ).toEqual({
      canSync: false,
      title:
        "1 local change of the current period will be ready to sync after the period ends.",
      readyCount: 0,
      inProgressCount: 1,
    });
  });

  it("adds queued requests to the ready count", () => {
    const viewModel = buildSyncBadgeViewModel(
      status({
        readyPeriodNumbers: [2, 3],
        readyItemCount: 4,
        queuedItemCount: 2,
      }),
      true,
      false,
    );

    expect(viewModel.canSync).toBe(true);
    expect(viewModel.readyCount).toBe(6);
    expect(viewModel.title).toBe(
      "Click to sync completed periods 2, 3 (4 changes) and 2 queued requests.",
    );
  });

  it("disables the badge while offline even when changes are ready", () => {
    expect(
      buildSyncBadgeViewModel(
        status({ readyPeriodNumbers: [1], readyItemCount: 3 }),
        false,
        false,
      ),
    ).toEqual({
      canSync: false,
      title: SYNC_BADGE_TITLES.offline,
      readyCount: 3,
      inProgressCount: 0,
    });
  });

  it("disables the badge while a sync is running", () => {
    const viewModel = buildSyncBadgeViewModel(
      status({ readyPeriodNumbers: [1], readyItemCount: 3 }),
      true,
      true,
    );

    expect(viewModel.canSync).toBe(false);
    expect(viewModel.title).toBe(SYNC_BADGE_TITLES.syncing);
  });
});

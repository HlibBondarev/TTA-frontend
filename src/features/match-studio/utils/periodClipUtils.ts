import type { StudioPeriodClip } from "../types/studioEngineTypes";

const compareClips = (a: StudioPeriodClip, b: StudioPeriodClip): number =>
  a.periodNumber - b.periodNumber || a.orderInPeriod - b.orderInPeriod;

/** Clips of one period in playing order. */
export const getClipsOfPeriod = (
  clips: readonly StudioPeriodClip[],
  periodNumber: number,
): StudioPeriodClip[] =>
  clips
    .filter((clip) => clip.periodNumber === periodNumber)
    .sort(compareClips);

/** Periods of the match and any further period that already has a clip, e.g. a shootout. */
export const getClipPeriods = (
  periodsCount: number,
  clips: readonly StudioPeriodClip[],
): number[] => {
  const periods = new Set(
    Array.from({ length: periodsCount }, (_, index) => index + 1),
  );
  for (const { periodNumber } of clips) periods.add(periodNumber);
  return [...periods].sort((a, b) => a - b);
};

/** Replaces the clips of one period and numbers them in the given order, starting at 0. */
const replacePeriod = (
  clips: readonly StudioPeriodClip[],
  periodNumber: number,
  periodClips: readonly StudioPeriodClip[],
): StudioPeriodClip[] =>
  [
    ...clips.filter((clip) => clip.periodNumber !== periodNumber),
    ...periodClips.map((clip, orderInPeriod) => ({ ...clip, orderInPeriod })),
  ].sort(compareClips);

/** Adds clips after the last part of a period. */
export const addClips = (
  clips: readonly StudioPeriodClip[],
  periodNumber: number,
  localPaths: readonly string[],
): StudioPeriodClip[] => {
  const newClips = localPaths.map((localPath) => ({
    clipId: crypto.randomUUID(),
    periodNumber,
    orderInPeriod: 0,
    localPath,
    probe: null,
  }));
  return replacePeriod(clips, periodNumber, [
    ...getClipsOfPeriod(clips, periodNumber),
    ...newClips,
  ]);
};

/** Changes the path of a clip; the measurements of the old file no longer apply. */
export const updateClipPath = (
  clips: readonly StudioPeriodClip[],
  clipId: string,
  localPath: string,
): StudioPeriodClip[] =>
  clips.map((clip) =>
    clip.clipId === clipId && clip.localPath !== localPath
      ? { ...clip, localPath, probe: null }
      : clip,
  );

export const removeClip = (
  clips: readonly StudioPeriodClip[],
  { clipId, periodNumber }: StudioPeriodClip,
): StudioPeriodClip[] =>
  replacePeriod(
    clips,
    periodNumber,
    getClipsOfPeriod(clips, periodNumber).filter(
      (clip) => clip.clipId !== clipId,
    ),
  );

/** Moves a clip one place up (`-1`) or down (`1`) within its period. */
export const moveClip = (
  clips: readonly StudioPeriodClip[],
  { clipId, periodNumber }: StudioPeriodClip,
  offset: -1 | 1,
): StudioPeriodClip[] => {
  const periodClips = getClipsOfPeriod(clips, periodNumber);
  const from = periodClips.findIndex((clip) => clip.clipId === clipId);
  const to = from + offset;
  if (from === -1 || to < 0 || to >= periodClips.length) return [...clips];
  const [moved] = periodClips.splice(from, 1);
  periodClips.splice(to, 0, moved);
  return replacePeriod(clips, periodNumber, periodClips);
};

export const hasBlankClipPath = (clips: readonly StudioPeriodClip[]): boolean =>
  clips.some(({ localPath }) => !localPath.trim());

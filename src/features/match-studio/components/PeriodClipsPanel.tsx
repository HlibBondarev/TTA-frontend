import React, { useId, useRef, useState } from "react";
import type { StudioPeriodClip } from "../types/studioEngineTypes";
import {
  cleanLocalPath,
  getFileName,
  getFolderPath,
  joinClipPath,
  stripPathQuotes,
} from "../utils/clipPathUtils";
import {
  addClips,
  getClipPeriods,
  getClipsOfPeriod,
  moveClip,
  removeClip,
  updateClipPath,
} from "../utils/periodClipUtils";
import { formatProbe } from "../utils/studioFormatUtils";
import {
  FIELD_CLASS,
  StudioButton,
  StudioNotice,
  StudioPanel,
} from "./StudioControls";

const VIDEO_ACCEPT = ".mov,.mp4,.m4v,video/*";

/** The file name, which a long path hides, and the video data once the engine has read it. */
const describeClip = ({ localPath, probe }: StudioPeriodClip): string =>
  [getFileName(localPath), probe ? formatProbe(probe) : ""]
    .filter(Boolean)
    .join(" · ");

interface ClipRowProps {
  clip: StudioPeriodClip;
  isLast: boolean;
  isLocked: boolean;
  onPathChange: (localPath: string) => void;
  onMove: (offset: -1 | 1) => void;
  onRemove: () => void;
}

const ClipRow: React.FC<ClipRowProps> = ({
  clip,
  isLast,
  isLocked,
  onPathChange,
  onMove,
  onRemove,
}) => {
  const part = clip.orderInPeriod + 1;
  const name = `period ${clip.periodNumber}, part ${part}`;
  return (
    <li className="space-y-1">
      <div className="flex items-center gap-2">
        <span className="w-12 shrink-0 text-[11px] font-bold text-gray-400">
          {`Part ${part}`}
        </span>
        <input
          type="text"
          spellCheck={false}
          aria-label={`Path of ${name}`}
          placeholder="D:\Matches\P1.MOV"
          value={clip.localPath}
          disabled={isLocked}
          onChange={(event) => onPathChange(stripPathQuotes(event.target.value))}
          onBlur={(event) => onPathChange(cleanLocalPath(event.target.value))}
          className={FIELD_CLASS}
        />
        <StudioButton
          aria-label={`Move ${name} up`}
          disabled={isLocked || clip.orderInPeriod === 0}
          onClick={() => onMove(-1)}
        >
          ↑
        </StudioButton>
        <StudioButton
          aria-label={`Move ${name} down`}
          disabled={isLocked || isLast}
          onClick={() => onMove(1)}
        >
          ↓
        </StudioButton>
        <StudioButton
          variant="danger"
          aria-label={`Delete ${name}`}
          disabled={isLocked}
          onClick={onRemove}
        >
          Delete
        </StudioButton>
      </div>
      <p className="pl-14 text-[11px] text-gray-500">{describeClip(clip)}</p>
    </li>
  );
};

interface PeriodSectionProps {
  periodNumber: number;
  clips: readonly StudioPeriodClip[];
  isLocked: boolean;
  onChange: (clips: StudioPeriodClip[]) => void;
  /** Tells whether files can be added; otherwise it asks for the match folder. */
  onRequireFolder: () => boolean;
  onAddFiles: (periodNumber: number, files: File[]) => void;
}

const PeriodSection: React.FC<PeriodSectionProps> = ({
  periodNumber,
  clips,
  isLocked,
  onChange,
  onRequireFolder,
  onAddFiles,
}) => {
  const titleId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const periodClips = getClipsOfPeriod(clips, periodNumber);

  return (
    <section
      aria-labelledby={titleId}
      className="space-y-2 rounded-xl border border-gray-800 bg-gray-950/60 p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 id={titleId} className="text-xs font-bold text-gray-200">
          {`Period ${periodNumber}`}
        </h3>
        <div className="flex gap-2">
          <input
            ref={fileInputRef}
            hidden
            multiple
            type="file"
            accept={VIDEO_ACCEPT}
            aria-label={`Video files of period ${periodNumber}`}
            onChange={(event) => {
              onAddFiles(periodNumber, [...(event.target.files ?? [])]);
              // Otherwise the browser ignores a second choice of the same file.
              event.target.value = "";
            }}
          />
          <StudioButton
            disabled={isLocked}
            onClick={() => {
              if (onRequireFolder()) fileInputRef.current?.click();
            }}
          >
            Choose Files…
          </StudioButton>
          <StudioButton
            disabled={isLocked}
            onClick={() => onChange(addClips(clips, periodNumber, [""]))}
          >
            Add Path
          </StudioButton>
        </div>
      </div>
      {periodClips.length === 0 ? (
        <p className="text-[11px] text-gray-500">No clips yet.</p>
      ) : (
        <ul className="space-y-2">
          {periodClips.map((clip, index) => (
            <ClipRow
              key={clip.clipId}
              clip={clip}
              isLast={index === periodClips.length - 1}
              isLocked={isLocked}
              onPathChange={(localPath) =>
                onChange(updateClipPath(clips, clip.clipId, localPath))
              }
              onMove={(offset) => onChange(moveClip(clips, clip, offset))}
              onRemove={() => onChange(removeClip(clips, clip))}
            />
          ))}
        </ul>
      )}
    </section>
  );
};

const compareFileNames = (a: File, b: File): number =>
  a.name.localeCompare(b.name, undefined, { numeric: true });

export interface PeriodClipsPanelProps {
  clips: readonly StudioPeriodClip[];
  periodsCount: number;
  /** The engine refuses other clips while it stitches the current ones. */
  isLocked: boolean;
  onChange: (clips: StudioPeriodClip[]) => void;
}

/** Binds the local video files of every period; long periods may consist of several parts. */
export const PeriodClipsPanel: React.FC<PeriodClipsPanelProps> = ({
  clips,
  periodsCount,
  isLocked,
  onChange,
}) => {
  const folderId = useId();
  const folderRef = useRef<HTMLInputElement>(null);
  const [folderPath, setFolderPath] = useState(() =>
    getFolderPath(clips[0]?.localPath ?? ""),
  );
  const [isFolderMissing, setIsFolderMissing] = useState(false);

  const changeFolder = (path: string) => {
    setFolderPath(path);
    setIsFolderMissing(false);
  };

  const requireFolder = (): boolean => {
    const hasFolder = cleanLocalPath(folderPath) !== "";
    setIsFolderMissing(!hasFolder);
    if (!hasFolder) folderRef.current?.focus();
    return hasFolder;
  };

  const addFiles = (periodNumber: number, files: File[]) => {
    const paths = files
      .toSorted(compareFileNames)
      .map((file) => joinClipPath(folderPath, file.name));
    if (paths.length > 0) onChange(addClips(clips, periodNumber, paths));
  };

  return (
    <StudioPanel
      title="Period Clips"
      description="The engine reads the original videos from this computer; nothing is uploaded."
    >
      {isLocked && (
        <StudioNotice tone="info">
          The clips cannot be changed while they are being stitched.
        </StudioNotice>
      )}
      <div className="space-y-1">
        <label
          htmlFor={folderId}
          className="block text-[11px] font-semibold text-gray-400"
        >
          Match Folder Path (optional)
        </label>
        <input
          ref={folderRef}
          id={folderId}
          type="text"
          spellCheck={false}
          placeholder="D:\Matches\2026-12-05"
          value={folderPath}
          disabled={isLocked}
          onChange={(event) => changeFolder(stripPathQuotes(event.target.value))}
          onBlur={(event) => setFolderPath(cleanLocalPath(event.target.value))}
          className={FIELD_CLASS}
        />
        {isFolderMissing && (
          <StudioNotice tone="error">
            Enter the Match Folder Path first: a browser tells only the name of a
            chosen file, not its folder.
          </StudioNotice>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        {getClipPeriods(periodsCount, clips).map((periodNumber) => (
          <PeriodSection
            key={periodNumber}
            periodNumber={periodNumber}
            clips={clips}
            isLocked={isLocked}
            onChange={onChange}
            onRequireFolder={requireFolder}
            onAddFiles={addFiles}
          />
        ))}
      </div>
    </StudioPanel>
  );
};

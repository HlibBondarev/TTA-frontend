const QUOTE = '"';
const WINDOWS_SEPARATOR = "\\";
const POSIX_SEPARATOR = "/";

const findLastSeparator = (path: string): number =>
  Math.max(
    path.lastIndexOf(WINDOWS_SEPARATOR),
    path.lastIndexOf(POSIX_SEPARATOR),
  );

/**
 * Removes the quotes that Windows "Copy as path" puts around a path. Text with only one of them is
 * left alone, so typing a path by hand is not disturbed.
 */
export const stripPathQuotes = (value: string): string => {
  const path = value.trim();
  const isQuoted =
    path.length > 1 && path.startsWith(QUOTE) && path.endsWith(QUOTE);
  return isQuoted ? path.slice(1, -1).trim() : value;
};

/** Cleans a finished path: no quotes at either end and no surrounding spaces. */
export const cleanLocalPath = (value: string): string => {
  let path = value.trim();
  if (path.startsWith(QUOTE)) path = path.slice(1);
  if (path.endsWith(QUOTE)) path = path.slice(0, -1);
  return path.trim();
};

/** Joins a folder and a file name with the separator that the folder already uses. */
export const joinClipPath = (folderPath: string, fileName: string): string => {
  const folder = cleanLocalPath(folderPath);
  if (findLastSeparator(folder) === folder.length - 1) {
    return `${folder}${fileName}`;
  }
  const isPosixPath =
    folder.includes(POSIX_SEPARATOR) && !folder.includes(WINDOWS_SEPARATOR);
  const separator = isPosixPath ? POSIX_SEPARATOR : WINDOWS_SEPARATOR;
  return `${folder}${separator}${fileName}`;
};

export const getFileName = (path: string): string =>
  path.slice(findLastSeparator(path) + 1);

/** Folder of a file; a drive or file system root keeps its separator. */
export const getFolderPath = (path: string): string => {
  const end = findLastSeparator(path);
  if (end === -1) return "";
  const folder = path.slice(0, end);
  return folder === "" || folder.endsWith(":") ? path.slice(0, end + 1) : folder;
};

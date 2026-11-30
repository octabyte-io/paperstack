import { isRunning, unfinished, type UploadLine } from './upload-line';

// What stopping the upload line asks first: Sign out while uploads run, and the upload panel's ×
// while files are unfinished. Plain TypeScript; the dialogs only show what these return.

/**
 * What Sign out asks first while uploads run ("2 uploads are still running. ..."); nothing when
 * nothing is sending or waiting, so it signs out at once.
 */
export function signOutQuestion(line: UploadLine): string | undefined {
  if (!isRunning(line)) return;
  const running = unfinished(line);
  const uploads = running === 1 ? '1 upload is' : `${String(running)} uploads are`;
  return `${uploads} still running. Signing out will stop ${running === 1 ? 'it' : 'them'}. Sign out anyway?`;
}

/**
 * What the panel's × asks first while files are unfinished ("Stop the 4 uploads that haven't
 * finished?"); nothing when nothing runs, so × just closes.
 */
export function stopQuestion(line: UploadLine): string | undefined {
  const count = unfinished(line);
  if (count === 0) return;
  return count === 1
    ? "Stop the 1 upload that hasn't finished?"
    : `Stop the ${String(count)} uploads that haven't finished?`;
}

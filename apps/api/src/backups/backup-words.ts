import type { Terminal } from '../cli/command.js';
import type { MissingFile } from './backup-entries.js';
import type { BackupManifest } from './backup-manifest.js';

/** The exit code of a backup done with a warning: some files missing or damaged (ADR 0151). */
export const doneWithWarning = 3;

/** How `missing` is named on screen: the document's title and version, or which logo. */
export function missingLine(missing: MissingFile): string {
  switch (missing.kind) {
    case 'version':
      return missing.problem === 'missing'
        ? `the file of version ${String(missing.version)} of "${missing.document}" is missing`
        : `the file of version ${String(missing.version)} of "${missing.document}" is damaged: its SHA-256 doesn't match`;
    case 'thumbnail':
      return `the thumbnail of version ${String(missing.version)} of "${missing.document}" is missing`;
    case 'logo':
      return `the logo of ${missing.organization} is missing`;
  }
}

/** `count` things named `one` (or `many`), for a person. */
export const counted = (count: number, one: string, many = `${one}s`) =>
  `${String(count)} ${count === 1 ? one : many}`;

/**
 * Warns on `terminal` (none under `--json`) of each file of `named`, then of `summary`, and
 * answers the exit code of done with a warning.
 */
export function doneWithMissing(
  terminal: Terminal | undefined,
  named: readonly MissingFile[],
  summary: string,
): number {
  for (const file of named) terminal?.err(`warning: ${missingLine(file)}`);
  terminal?.err(`warning: ${summary}`);
  return doneWithWarning;
}

/** When a backup was made, for a person: `YYYY-MM-DD HH:MM UTC`. */
export const whenText = (madeAt: string) => `${madeAt.slice(0, 10)} ${madeAt.slice(11, 16)} UTC`;

/** What a backup holds, as its manifest counts it, for a person. */
export function countsText(counts: BackupManifest['counts']): string {
  return [
    counted(counts.organizations, 'organization'),
    counted(counts.users, 'user'),
    counted(counts.documents, 'document'),
    `${counted(counts.versions, 'version')} (${sizeText(counts.versionFileBytes)})`,
    counted(counts.thumbnails, 'thumbnail'),
    counted(counts.logos, 'logo'),
    counted(counts.plugins.length, 'plugin'),
    counted(counts.ocrLanguageFiles, 'OCR language file'),
  ].join(', ');
}

/** The unit `bytes` reads best in (bytes, KB, MB, GB or TB, of 1024), and how many bytes it is. */
export function sizeUnit(bytes: number): { unit: string; per: number } {
  const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  let step = 0;
  while (step < units.length - 1 && bytes >= 1024 ** (step + 1)) step += 1;
  return { unit: units[step] ?? 'bytes', per: 1024 ** step };
}

/** `bytes` for a person: bytes, KB, MB or GB (of 1024). */
export function sizeText(bytes: number): string {
  const { unit, per } = sizeUnit(bytes);
  return per === 1 ? `${String(bytes)} bytes` : `${(bytes / per).toFixed(1)} ${unit}`;
}

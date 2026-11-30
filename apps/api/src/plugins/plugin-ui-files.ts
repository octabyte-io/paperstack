// Plugin UI files (ADR 0096): the prebuilt browser file and the optional CSS file a manifest's `ui`
// block names, read with the rest of the folder at start-up and kept in memory, each under a
// fingerprint of its bytes. They are only read as bytes: the JavaScript is never parsed or run here.
import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import type { PluginManifest } from '@octabyte-io/paperstack-plugin-sdk/manifest';

/** The most a UI file may weigh: 2 MB. */
const mostBytes = 2 * 1024 * 1024;

/** The two kinds of UI file: the browser file (`ui.file`) and its CSS (`ui.css`). */
export type PluginUIFileKind = 'file' | 'css';

/** One UI file as read at start-up. */
export interface PluginUIFile {
  /** Its path inside the plugin's folder, as the manifest writes it. */
  readonly path: string;
  /** Its bytes, served exactly as they are. */
  readonly bytes: Buffer;
  /** A fingerprint of its bytes: the same bytes always give the same one, changed bytes a new one. */
  readonly fingerprint: string;
}

/** The UI files of one plugin, each when its manifest names one. */
export type PluginUIFiles = Partial<Record<PluginUIFileKind, PluginUIFile>>;

/** The ending of each kind of UI file's address, and the content type it is served with. */
export const served: Record<PluginUIFileKind, { ending: string; type: string }> = {
  file: { ending: '.js', type: 'text/javascript; charset=utf-8' },
  css: { ending: '.css', type: 'text/css; charset=utf-8' },
};

/** The last part of the address a UI file of `kind` is served at: its fingerprint and ending. */
export const servedName = (file: PluginUIFile, kind: PluginUIFileKind): string =>
  `${file.fingerprint}${served[kind].ending}`;

/**
 * The address plugin `name`'s UI file of `kind` among `files` is served at, carrying its
 * fingerprint; `null` when it has none.
 */
export const addressOf = (
  name: string,
  files: PluginUIFiles,
  kind: PluginUIFileKind,
): string | null => {
  const file = files[kind];
  return file ? `/api/v1/plugins/${name}/ui/${servedName(file, kind)}` : null;
};

/** The fingerprint of `bytes`: their SHA-256, in hex. */
const fingerprintOf = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

/** What each kind of UI file is called in a problem. */
const kindName: Record<PluginUIFileKind, string> = { file: 'UI file', css: 'UI CSS file' };

/** Whether `path` lies inside `folder` (both real paths). */
const isInside = (folder: string, path: string): boolean => {
  const way = relative(folder, path);
  return way !== '' && !way.startsWith(`..${sep}`) && way !== '..' && !isAbsolute(way);
};

/** Reads the UI file `path` of `kind` in the plugin folder `folder`, or the problem with it. */
async function readUIFile(
  folder: string,
  kind: PluginUIFileKind,
  path: string,
): Promise<{ file: PluginUIFile } | { problem: string }> {
  const named = `The ${kindName[kind]} ${path}`;
  const outside = { problem: `${named} is outside the plugin’s folder` };
  if (!isInside(folder, join(folder, path))) return outside;
  let real: string;
  try {
    real = await realpath(join(folder, path));
  } catch {
    return { problem: `${named} is missing` };
  }
  // A link inside the folder may still point out of it.
  if (!isInside(await realpath(folder), real)) return outside;
  const found = await stat(real);
  if (!found.isFile()) return { problem: `${named} is missing` };
  if (found.size > mostBytes) return { problem: `${named} is over 2 MB` };
  const bytes = await readFile(real);
  if (bytes.length === 0) return { problem: `${named} is empty` };
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { problem: `${named} is not valid UTF-8` };
  }
  return { file: { path, bytes, fingerprint: fingerprintOf(bytes) } };
}

/**
 * Reads the UI files `manifest` names in the plugin folder `folder`: all of them, or every problem
 * with them (missing, empty, not valid UTF-8, over 2 MB or outside the folder).
 */
export async function readPluginUIFiles(
  folder: string,
  manifest: PluginManifest,
): Promise<{ files: PluginUIFiles } | { problems: string[] }> {
  const files: PluginUIFiles = {};
  const problems: string[] = [];
  for (const kind of ['file', 'css'] as const) {
    const path = manifest.ui?.[kind];
    if (path === undefined) continue;
    const read = await readUIFile(folder, kind, path);
    if ('problem' in read) problems.push(read.problem);
    else files[kind] = read.file;
  }
  return problems.length > 0 ? { problems } : { files };
}

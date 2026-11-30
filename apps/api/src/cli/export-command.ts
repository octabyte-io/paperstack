import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { counted, doneWithWarning, sizeText, sizeUnit, whenText } from '../backups/backup-words.js';
import type { LeftOutRow } from '../exports/archive/left-out-csv.js';
import type { Export, StartExportInput } from '../exports/exports.schemas.js';
import { type Command, type CommandCall, ErrorLineFailure, type Terminal } from './command.js';
import {
  changeThroughDoor,
  type DoorRequest,
  downloadThroughDoor,
  readThroughDoor,
} from './door-client.js';
import { saveZip, targetOf, type ZipTarget } from './export-zip.js';
import { exportCall, folderNames } from './calls.js';

/** How often the command asks how far the export got, in milliseconds (ADR 0150). */
const pollEveryMs = 2000;

/**
 * `paperstack export` (ADR 0150): starts the very export the web's Export button starts, through
 * the api's local-only door for the person `--as` names, waits until it is ready, saves its ZIP
 * into the backups folder (or `--output`), then deletes the stored copy unless `--keep`. Exit 3
 * when files vanished from it while it ran; Ctrl+C cancels it, or drops its download.
 */
export const exportCommand: Command = {
  ...exportCall,
  group: 'Export',
  synopsis: 'export',
  summary: 'Export a folder or the whole organization into the backups folder',
  help: [
    'Usage: docker compose exec api paperstack export --as <email> (--organization | --folder <path or id>)',
    '       [--current-only] [--output <file> | --output -] [--keep] [--json]',
    '',
    'Exports a folder, or the whole organization, exactly as Export… in the web does, for the person',
    '--as names: the same ZIP, limits and audit entries (marked as from the command line), with only',
    'what that person may download in it. It shows in their Exports list while it builds, marked',
    '"From the command line"; no email is sent. The command waits until it is ready, then saves it',
    'into the backups folder (BACKUPS_FOLDER, ./backups by default) under its own name, readable by',
    'its owner only, as .partial until it is complete; a ZIP of that name already there is kept, the',
    'new one numbered " (2)". Then the copy kept on the server is deleted, unless --keep.',
    '',
    'A folder is named by its id, or by its path as that person sees the folders, such as',
    '"Clients/Acme" (ignoring case); when two folders they see have that path, it lists their ids.',
    'Only the Owner and Admins may export the whole organization.',
    'At a terminal it shows how far it got, on the error output. Ctrl+C while it waits or builds',
    'cancels the export; while it downloads, it deletes the .partial and leaves the export ready in',
    'the Exports list. A second Ctrl+C quits at once.',
    '',
    'Exit codes: 0 done (View-only documents left out too), 3 done, but files were missing, damaged',
    'or deleted while it ran (each named by title on the error output), 1 refused or failed, 2 called',
    'the wrong way.',
    '',
    'Flags:',
    '  --as <email>             Who is exporting: an active member, named in the audit log',
    '  --organization           Export the whole organization (Owner or Admin)',
    '  --folder <path or id>    Export one folder, with every folder inside it',
    '  --current-only           Only the current version of each document (default: all versions)',
    '  --output <file>          Save the ZIP as this file in the api container, replacing it',
    '  --output -               Send the ZIP to standard output (use docker compose exec -T);',
    '                           the last line goes to the error output',
    '  --keep                   Keep the export in the person’s Exports list too, for 7 days',
    "  --json                   Print the api's answer for the export (not with --output -)",
    '  --help, -h               Show this help',
    '',
    'Example, every night from cron:',
    '  17 3 * * * cd /srv/paperstack && docker compose exec -T api paperstack export --as sara@example.com --folder "Invoices 2026"',
    'Example, straight to this machine:',
    '  docker compose exec -T api paperstack export --as sara@example.com --organization --output - > export.zip',
  ],
  run: runExport,
};

const FolderId = z.uuid();

/** The email of the person `--as` names, whom every call through the door is for. */
const asOf = (call: CommandCall) => call.values.get('as') ?? '';

/** What the command exports, as the start's body names it (it has no selection). */
type ExportCover = { scope: 'organization' } | { scope: 'folder'; folderId: string };

/** A folder path the person sees more than once, the ids listed so they can name one. */
const pathTwice = (path: string, ids: string[]) =>
  new ErrorLineFailure(
    'folder_path_ambiguous',
    `${String(ids.length)} folders you can see have the path ${path}: ${ids.sort().join(', ')}. Name the one to export by its id.`,
  );

/** How `--folder` names the folder: by its id, or by its path (its names, top first). */
type FolderNamed = { id: string } | { path: string[] };

const folderNamedBy = (given: string): FolderNamed =>
  FolderId.safeParse(given).success ? { id: given } : { path: folderNames(given) };

/** What a path is matched against in the api's folder list: each folder's place and name. */
const SeenFolders = z.object({
  items: z.array(z.object({ id: z.string(), parentId: z.string().nullable(), name: z.string() })),
});

type SeenFolder = z.infer<typeof SeenFolders>['items'][number];

/**
 * What `call` exports, as the start's body names it: the organization, or the folder given by id,
 * or by its path as the person named by `--as` sees the folders (ignoring case), read through the
 * door.
 */
async function coverOf(call: CommandCall): Promise<ExportCover> {
  if (call.lists.has('organization')) return { scope: 'organization' };
  const named = folderNamedBy(call.values.get('folder') ?? '');
  if ('id' in named) return { scope: 'folder', folderId: named.id };
  const path = named.path.join('/');
  const { items } = SeenFolders.parse(
    await readThroughDoor(call.env, '/folders', { as: asOf(call) }),
  );
  const byId = new Map(items.map((folder) => [folder.id, folder]));
  const pathOf = (folder: SeenFolder): string => {
    const parent = folder.parentId === null ? undefined : byId.get(folder.parentId);
    return parent === undefined ? folder.name : `${pathOf(parent)}/${folder.name}`;
  };
  const sought = path.toLowerCase();
  const matching = items.filter((folder) => pathOf(folder).toLowerCase() === sought);
  const [only] = matching;
  if (only === undefined) {
    throw new ErrorLineFailure('folder_not_found', `No folder you can see has the path ${path}.`);
  }
  if (matching.length > 1)
    throw pathTwice(
      path,
      matching.map(({ id }) => id),
    );
  return { scope: 'folder', folderId: only.id };
}

/** `done` of `total` bytes, both in the unit `total` reads best in: `1.2 of 3.4 GB`. */
function ofSize(done: number, total: number): string {
  const { unit, per } = sizeUnit(total);
  if (per === 1) return `${String(done)} of ${String(total)} bytes`;
  return `${(done / per).toFixed(1)} of ${(total / per).toFixed(1)} ${unit}`;
}

/** How far `exported` got, for the live line: `Building… 1,240 of 5,000 documents`. */
function progressOf(exported: Export): string {
  if (exported.state === 'waiting') return 'Waiting to start';
  const [done, total] = [exported.documentsDone, exported.documentCount].map((count) =>
    count.toLocaleString('en-US'),
  );
  return `Building… ${done ?? ''} of ${total ?? ''} ${exported.documentCount === 1 ? 'document' : 'documents'}`;
}

/** Shows `line` as the live line at a terminal, only when it changed; nothing without one. */
function liveLine(call: CommandCall): (line: string) => void {
  const { terminal } = call;
  let shown = '';
  return (line) => {
    if (!terminal.attached || line === shown) return;
    shown = line;
    terminal.status?.(line);
  };
}

/** Ctrl+C: the command stopped, saying what became of the export. */
const stopped = (what: string) => new ErrorLineFailure('interrupted', `stopped; ${what}`);

/** Sends the change `method path` through the door and answers its body; any refusal is thrown. */
async function changed(
  env: NodeJS.ProcessEnv,
  method: string,
  path: string,
  sent: DoorRequest,
): Promise<unknown> {
  const answer = await changeThroughDoor(env, method, path, sent, {
    alreadySo: new Set(),
    hints: {},
  });
  return answer.changed ? answer.body : undefined;
}

/**
 * Cancels export `id` after Ctrl+C while it waits or builds, as the Cancel button does, and
 * answers the failure saying so; one no longer live by then is left as it is.
 */
async function cancelled(call: CommandCall, id: string): Promise<ErrorLineFailure> {
  const as = asOf(call);
  const answer = await changeThroughDoor(
    call.env,
    'POST',
    `/exports/${id}/cancel`,
    { as },
    { alreadySo: new Set(['export_not_live']), hints: {} },
  );
  return stopped(
    answer.changed
      ? 'the export was cancelled.'
      : 'the export had already finished building, so it was left in the Exports list.',
  );
}

/**
 * Asks how far export `id` got every 2 seconds, with no time limit, until it is ready, and answers
 * it; a failed or cancelled export is thrown as one `error:` line, and Ctrl+C cancels it.
 */
async function untilReady(
  call: CommandCall,
  started: Export,
  show: (line: string) => void,
): Promise<Export> {
  const stop = call.terminal.interrupted;
  let exported = started;
  for (;;) {
    const live = exported.state === 'waiting' || exported.state === 'running';
    if (live && stop?.aborted === true) throw await cancelled(call, exported.id);
    if (exported.state === 'ready') return exported;
    if (exported.state === 'failed') {
      throw new ErrorLineFailure(
        'export_failed',
        `the export failed: ${exported.problem ?? 'something went wrong'}.`,
      );
    }
    if (!live) {
      throw new ErrorLineFailure(
        'export_cancelled',
        'the export was cancelled before it was ready (in the Exports list).',
      );
    }
    show(progressOf(exported));
    // Ctrl+C ends the wait at once; a read already sent is quick, and is let finish.
    await sleep(pollEveryMs, undefined, { signal: stop }).catch(() => undefined);
    exported = (await readThroughDoor(call.env, `/exports/${exported.id}`, {
      as: asOf(call),
    })) as Export;
  }
}

/** `ready`'s counts and size, for the last line: `(2 documents, 1 left out, 3.4 MB)`. */
const countsOf = (ready: Export) =>
  `(${counted(ready.documentCount, 'document')}, ${String(ready.leftOutCount)} left out, ${sizeText(ready.sizeBytes ?? 0)})`;

/**
 * Downloads ready export `ready` to `target`, showing how far it got; Ctrl+C drops the download
 * (and its `.partial`) and leaves the export ready.
 */
async function download(
  call: CommandCall,
  ready: Export,
  target: ZipTarget,
  show: (line: string) => void,
) {
  const stop = call.terminal.interrupted;
  const size = ready.sizeBytes ?? 0;
  try {
    return await saveZip(
      target,
      ready.fileName ?? `${ready.id}.zip`,
      async (into) => {
        show(`Downloading… ${ofSize(0, size)}`);
        await downloadThroughDoor(call.env, `/exports/${ready.id}/download`, {
          as: asOf(call),
          into,
          onBytes: (bytes) => {
            show(`Downloading… ${ofSize(bytes, size)}`);
          },
          stop,
        });
      },
      ready.leftOutCount > 0,
    );
  } catch (error) {
    if (stop?.aborted !== true) throw error;
    const stays = `The export stays ready in the Exports list until ${whenText(ready.keepUntil ?? '')}.`;
    throw stopped(
      target.kind === 'stdout'
        ? `the ZIP sent to standard output is incomplete. ${stays}`
        : `the download was deleted. ${stays}`,
    );
  }
}

/**
 * Warns on `terminal`'s error output (under `--json` too: standard output keeps only the JSON) of
 * each file in `vanished`: missing, damaged or deleted while the export ran (`undefined` when
 * `left out.csv` couldn't be read back), and answers the exit code: done, or done with a warning.
 */
function warnOfVanished(terminal: Terminal, vanished: LeftOutRow[] | undefined): number {
  if (vanished === undefined) {
    terminal.err(
      'warning: left out.csv couldn’t be read back: look in it for files missing, damaged or deleted while the export ran.',
    );
    return doneWithWarning;
  }
  if (vanished.length === 0) return 0;
  for (const { title, reason } of vanished) {
    terminal.err(
      reason === 'deleted_while_running'
        ? `warning: "${title}" isn’t in the ZIP: it was deleted while the export ran`
        : `warning: "${title}" isn’t in the ZIP: its file is missing or damaged`,
    );
  }
  const them = vanished.length === 1 ? 'it' : 'them';
  terminal.err(
    `warning: Export incomplete: ${counted(vanished.length, 'file')} missing, damaged or deleted while it ran (left out.csv in the ZIP lists ${them}).`,
  );
  return doneWithWarning;
}

async function runExport(call: CommandCall): Promise<number> {
  const { env, flags, terminal, json } = call;
  const as = asOf(call);
  const stop = terminal.interrupted;
  terminal.stopsByItself?.({ quitsOnSecond: true });
  // Checked first, so no export is started that couldn't be saved.
  const target = await targetOf(call);
  const cover = await coverOf(call);
  if (stop?.aborted === true) throw stopped('no export was started.');
  const body: StartExportInput = {
    ...cover,
    versions: flags.has('current-only') ? 'current' : 'all',
  };
  const started = (await changed(env, 'POST', '/exports', { as, body })) as Export;
  const show = json ? () => undefined : liveLine(call);
  const ready = await untilReady(call, started, show);
  const { where, vanished } = await download(call, ready, target, show);
  if (!flags.has('keep')) {
    await changed(env, 'DELETE', `/exports/${ready.id}`, { as });
  }
  if (json) terminal.out(JSON.stringify(ready));
  else if (target.kind === 'stdout') {
    terminal.err(`Export ready: sent to standard output as ${where} ${countsOf(ready)}`);
  } else terminal.out(`Export ready: ${where} ${countsOf(ready)}`);
  return warnOfVanished(terminal, vanished);
}

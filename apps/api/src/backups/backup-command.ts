import { type Command, type CommandCall, ErrorLineFailure } from '../cli/command.js';
import { progressOn } from './backup-progress.js';
import { counted, doneWithMissing, missingLine, sizeText } from './backup-words.js';
import { makeBackup } from './make-backup.js';
import { backupCall } from '../cli/calls.js';

/**
 * `paperstack backup` (ADRs 0129, 0135, 0151): makes one backup of the whole install into the
 * backups folder, or streams it to standard output with `--output -`, in a process of its own
 * talking straight to the database and storage, so it works with the api stopped. Exit 0 done, 3
 * done with files missing or damaged.
 */
export const backup: Command = {
  ...backupCall,
  group: 'Backup',
  synopsis: 'backup',
  summary: 'Make one backup of the whole install',
  help: [
    'Usage: docker compose exec api paperstack backup [--without-files] [--json]',
    '       docker compose exec -T api paperstack backup --output - > <file>',
    '',
    'Makes one backup of the whole install while PaperStack keeps running: the database (every',
    "plugin's data included), every stored file it names, the plugins and OCR languages folders, and",
    'the settings with every secret left out. It is written to the backups folder (BACKUPS_FOLDER,',
    './backups by default) as paperstack-backup-<UTC time>-v<version>.tar, readable by its owner only,',
    'or with --output - sent to standard output as it is made, to lock it with age or gpg or copy it',
    'off the server.',
    'It works with the api stopped too: docker compose run --rm api paperstack backup.',
    'Needs no --as: it is recorded in the audit log as done by System, from the command line.',
    'There is no Settings screen for backups.',
    '',
    'With --without-files it keeps everything but the stored files (version files, thumbnails,',
    'logos), for big libraries whose storage is kept safe another way: it is named',
    '…-without-files.tar and lists each file it left out by storage key and SHA-256. It can only be',
    'restored with the files already in storage (restore --files-in-storage). A file deleted for',
    'good is removed from storage, so the bucket must keep deleted files (S3 versioning or a',
    'lifecycle rule) as long as backups are kept.',
    '',
    "Before it starts it checks that the api can write the backups folder and that the folder's disk",
    'has room for the backup (not with --output -). At a terminal it shows its size estimate and',
    'each step as it goes, on the error output. Ctrl+C stops it with no backup written; so do a disk',
    'that fills or storage that stops answering partway.',
    '',
    "Exit codes: 0 done, 1 couldn't, 3 done, but some files are missing or damaged (named on the",
    'error output, and in missing-files.json inside the backup).',
    '',
    'Flags:',
    '  --output -   Send the backup to standard output instead of the backups folder',
    '  --without-files',
    '               Leave the stored files out, listing them instead',
    '  --json       Print { "file", "bytes", "format", "version", "madeAt", "files", "counts", "missingFiles" } as JSON',
    '               (not with --output -)',
    '  --help, -h   Show this help',
    '',
    'Example, every night from cron:',
    '  17 2 * * * cd /srv/paperstack && docker compose exec -T api paperstack backup >> backups/backup.log 2>&1',
    'Example, locked with age as it is made:',
    '  docker compose exec -T api paperstack backup --output - | age -r <recipient> > paperstack-backup.tar.age',
  ],
  run: runBackup,
};

async function runBackup({
  json,
  flags,
  env,
  terminal,
  clock,
  storage,
  backupsRoom,
}: CommandCall): Promise<number> {
  const toStdout = flags.has('output');
  if (toStdout && json) {
    throw new ErrorLineFailure(
      'wrong_usage',
      "--output - and --json can't go together: standard output holds the backup.",
      2,
    );
  }
  terminal.stopsByItself?.();
  const result = await makeBackup({
    env,
    clock,
    storage,
    withoutFiles: flags.has('without-files'),
    onMissing: (missing) => {
      if (!json) terminal.err(`warning: ${missingLine(missing)}`);
    },
    output: toStdout ? terminal.outBytes() : undefined,
    progress: progressOn(terminal.attached && !json ? terminal : undefined),
    stop: terminal.interrupted,
    backupsRoom,
  });
  const made = `${result.file} (${sizeText(result.bytes)})`;
  if (json) terminal.out(JSON.stringify(result));
  else if (toStdout) terminal.err(`Backup sent to standard output: ${made}.`);
  else terminal.out(`Backup made: ${made} in the backups folder.`);
  const missing = result.missingFiles.length;
  if (missing === 0) return 0;
  // Each was named as the copy found it.
  return doneWithMissing(
    json ? undefined : terminal,
    [],
    `${counted(missing, 'file is', 'files are')} missing or damaged; missing-files.json in the backup lists them.`,
  );
}

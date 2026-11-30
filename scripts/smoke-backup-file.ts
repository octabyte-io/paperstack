// The backup file in the backup pass of `pnpm smoke` (scripts/smoke-backup.ts): `paperstack backup`
// runs while uploads go on, the file is its owner's only with no `.partial` left, `restore --check`
// says "Backup OK", and no byte of it holds a secret, nor does its database copy hold a plugin
// secret's plain value.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { envSettings, rootDir, runChecked } from './smoke-compose.ts';
import { expectEqual, sha256, step, uploadFile } from './smoke-http.ts';
import {
  backupsPath,
  compose,
  fresh,
  inApi,
  paperstack,
  secretSettings,
  stackFolders,
} from './smoke-backup-stack.ts';

/** An upload made while the backup ran, and its file's SHA-256. */
export interface DuringBackup {
  id: string;
  file: string;
}

/**
 * `paperstack backup` while the owner (`cookie`) uploads a small text file every quarter second: every
 * upload is kept, the backup is its owner's only with no `.partial` left, and `restore --check`
 * says "Backup OK". Answers the backup's name and the uploads made meanwhile.
 */
export async function backupWhileUploading(
  cookie: string,
): Promise<{ file: string; during: DuringBackup[] }> {
  const during: DuringBackup[] = [];
  let file = '';
  await step(
    'docker compose exec api paperstack backup runs while uploads go on, each one kept',
    async () => {
      const backupRun = { running: true };
      const backup = paperstack(['backup', '--json']).finally(() => {
        backupRun.running = false;
      });
      for (let number = 1; backupRun.running || number <= 3; number += 1) {
        const bytes = Buffer.from(`Uploaded while the backup ran: ${fresh(String(number))}\n`);
        const uploaded = await uploadFile(cookie, `during-backup-${String(number)}.txt`, bytes);
        expectEqual(uploaded.status, 201, 'upload status');
        during.push({ id: uploaded.document.id, file: sha256(bytes) });
        await sleep(250);
      }
      const ran = await backup;
      expectEqual(ran.status, 0, `backup exit code (${ran.stderr})`);
      file = (JSON.parse(ran.stdout) as { file: string }).file;
    },
    0,
  );
  await step('the backup file is its owner’s only (0600), with no .partial left', async () => {
    const listed = await inApi(['ls', '-A', backupsPath]);
    expectEqual(listed.stdout.trim().split('\n'), [file], 'the backups folder');
    const mode = await inApi(['stat', '-c', '%a %U', `${backupsPath}/${file}`]);
    expectEqual(mode.stdout.trim(), '600 node', 'mode and owner');
  });
  await step('docker compose exec api paperstack restore --check says Backup OK', async () => {
    const checked = await paperstack(['restore', '--check', file]);
    expectEqual(
      { status: checked.status, ok: checked.stdout.includes('Backup OK') },
      { status: 0, ok: true },
      `restore --check (${checked.stdout}${checked.stderr})`,
    );
  });
  return { file, during };
}

/**
 * The backup `file`, copied off the server into the kept folder: no byte of it holds SECRETS_KEY,
 * the previous key, the S3 secret, the SMTP password or a plugin secret's plain value (each of
 * `pluginSecrets`, by what it is); settings.env names the secrets, blank; and the database copy,
 * opened with pg_restore, holds the plugin secrets locked, never plain.
 */
export async function backupHoldsNoSecret(
  file: string,
  pluginSecrets: Record<string, string>,
): Promise<void> {
  const copy = join(stackFolders().kept, file);
  const top = file.replace(/\.tar$/, '');
  await step('docker compose cp copies the backup off the server', async () => {
    const copied = await compose(['cp', `api:${backupsPath}/${file}`, copy]);
    expectEqual(copied.status, 0, `docker compose cp exit code (${copied.stderr})`);
  });
  const named = {
    SECRETS_KEY: envSettings['SECRETS_KEY'] ?? '',
    ...secretSettings,
    ...pluginSecrets,
  };
  await step('no byte of the backup file holds a secret', async () => {
    const whole = await readFile(copy);
    const found = Object.entries(named).filter(([, value]) => whole.includes(value));
    expectEqual(
      found.map(([name]) => name),
      [],
      'secrets in the backup',
    );
  });
  await step('settings.env names every secret, blank', async () => {
    const text = await runChecked('tar', ['-xOf', copy, `${top}/settings.env`], { cwd: rootDir });
    const blank = [
      ...['SECRETS_KEY', 'SECRETS_PREVIOUS_KEYS', 'STORAGE_S3_ACCESS_KEY_ID'],
      ...['STORAGE_S3_SECRET_ACCESS_KEY', 'SMTP_PASSWORD', 'DATABASE_URL', 'REDIS_URL'],
    ].map((name) => `# ${name}=`);
    expectEqual(
      blank.filter((line) => !text.split('\n').includes(line)),
      [],
      'secrets not named blank',
    );
  });
  await step('the database copy holds the plugin secrets locked, never plain', async () => {
    // Opened inside the api container, with its own pg_restore: the copy is compressed.
    const opened = await inApi([
      'sh',
      '-c',
      `tar -xOf ${backupsPath}/${file} ${top}/database.dump | pg_restore --data-only --table=plugin_secrets --file=-`,
    ]);
    expectEqual(opened.status, 0, `pg_restore exit code (${opened.stderr})`);
    const values = Object.values(pluginSecrets);
    expectEqual(
      {
        plain: values.filter((value) => opened.stdout.includes(value)),
        locked: opened.stdout.match(/\tv1\.[\w-]+\.[\w-]+\.[\w-]+\t/g)?.length,
      },
      { plain: [], locked: values.length },
      'plugin secrets in the database copy',
    );
  });
}

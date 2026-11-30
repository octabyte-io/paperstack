import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { realPdf } from '@paperstack/config/test-files';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrateDatabase } from '../database/migrate.js';
import { Secrets, SecretsKey } from '../secrets/secrets.js';
import { readAuditLog } from '../testing/audit.js';
import { backupSetup, backupsIn, putFile, readBackup } from '../testing/backups.js';
import { runCommand as paperstack } from '../testing/fake-terminal.js';
import { logoClient, logoIdOf, solidPng } from '../testing/logos.js';
import { startTestDatabase } from '../testing/postgres.js';
import { testStorageFolder } from '../testing/storage-folders.js';
import { testSecretsKey } from '../testing/test-api-env.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addOwner } from '../testing/users.js';
import { paperstackVersion } from '../version.js';

/** A file name longer than a plain tar header holds. */
const longName = `${'a'.repeat(150)}.js`;

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** When the newest core migration was made, from the migrations' own journal. */
function newestMigrationAt(): string {
  const journal = JSON.parse(
    readFileSync(new URL('../../drizzle/meta/_journal.json', import.meta.url), 'utf8'),
  ) as { entries: { when: number }[] };
  return new Date(Math.max(...journal.entries.map(({ when }) => when))).toISOString();
}

const backupName = new RegExp(
  `^paperstack-backup-\\d{4}-\\d{2}-\\d{2}-\\d{6}-v${paperstackVersion.replaceAll('.', '\\.')}\\.tar$`,
);

describe('paperstack backup', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let setup: ReturnType<typeof backupSetup>;

  beforeAll(async () => {
    harness = await startUploadHarness();
  });

  beforeEach(async () => {
    await harness.reset();
    await harness.sql('update organizations set logo_id = null');
    setup = backupSetup(harness.databaseUrl, harness.storageFolder);
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Uploads a PDF as `title` and answers its document id and its version's storage key. */
  async function upload(fileName: string, bytes: Buffer) {
    const answer = await harness.upload([filePart(fileName, bytes, 'application/pdf')]);
    const id = String(answer.body.id);
    const [row] = await harness.sql(
      'select storage_key from document_versions where document_id = $1 order by version_number desc',
      [id],
    );
    return { id, key: String(row?.storage_key) };
  }

  const storedBytes = (key: string) => readFile(join(harness.storageFolder, key));

  /** Fills the install: two documents, three versions, a thumbnail, a logo, a plugin, a language. */
  async function fill() {
    const lease = await upload('Lease.pdf', realPdf(2000));
    await harness.addVersion(lease.id, [filePart('Lease.pdf', realPdf(3000), 'application/pdf')]);
    const invoice = await upload('Invoice.pdf', realPdf(1000));
    putFile(harness.storageFolder, `${invoice.key}-thumbnail`, 'a thumbnail');
    await harness.sql(
      `update document_versions set thumbnail_key = storage_key || '-thumbnail' where storage_key = $1`,
      [invoice.key],
    );
    const logo = await logoClient(harness).upload(await solidPng(64, 64));
    putFile(setup.pluginsFolder, 'hello/manifest.json', '{"name":"hello"}');
    // A name too long for a plain tar header, kept whole through a pax header.
    putFile(setup.pluginsFolder, `hello/${longName}`, 'long');
    putFile(setup.ocrLanguagesFolder, 'fin.traineddata', 'Finnish');
    const keys = (
      await harness.sql('select storage_key from document_versions order by storage_key')
    ).map(({ storage_key }) => String(storage_key));
    const logoKey = `${harness.owner.organizationId}/logos/${logoIdOf(logo.body.logoUrl)}`;
    return { lease, invoice, keys, logoKey };
  }

  it('makes one named, owner-only tar of a filled install, every entry in order, with its manifest and checksums', async () => {
    const { invoice, keys, logoKey } = await fill();

    const ran = await paperstack(['backup'], setup.env);

    expect(ran.code).toBe(0);
    expect(ran.err).toEqual([]);
    const [file = ''] = backupsIn(setup.backupsFolder);
    expect(file).toMatch(backupName);
    expect(backupsIn(setup.backupsFolder)).toEqual([file]);
    expect(ran.out).toEqual([
      expect.stringMatching(
        new RegExp(
          `^Backup made: ${file.replaceAll('.', '\\.')} \\(\\d+\\.\\d KB\\) in the backups folder\\.$`,
        ),
      ),
    ]);
    const path = join(setup.backupsFolder, file);
    expect(statSync(path).mode & 0o777).toBe(0o600);

    const top = file.replace(/\.tar$/, '');
    const backup = readBackup(path);
    const storedKeys = [...keys, `${invoice.key}-thumbnail`, logoKey].sort();
    expect(backup.entries).toEqual([
      `${top}/`,
      `${top}/manifest.json`,
      `${top}/database.dump`,
      ...storedKeys.map((key) => `${top}/files/${key}`),
      `${top}/plugins/`,
      `${top}/plugins/hello/`,
      `${top}/plugins/hello/${longName}`,
      `${top}/plugins/hello/manifest.json`,
      `${top}/ocr-languages/`,
      `${top}/ocr-languages/fin.traineddata`,
      `${top}/settings.env`,
      `${top}/missing-files.json`,
      `${top}/checksums.sha256`,
    ]);
    for (const key of storedKeys) {
      expect(backup.bytes(`files/${key}`).equals(await storedBytes(key))).toBe(true);
    }
    expect(backup.text('plugins/hello/manifest.json')).toBe('{"name":"hello"}');
    expect(backup.text(`plugins/hello/${longName}`)).toBe('long');
    expect(backup.text('ocr-languages/fin.traineddata')).toBe('Finnish');
    expect(backup.bytes('database.dump').subarray(0, 5).toString()).toBe('PGDMP');
    expect(backup.text('missing-files.json')).toBe('[]\n');

    const manifest = JSON.parse(backup.text('manifest.json')) as Record<string, unknown>;
    expect(manifest).toEqual({
      format: 1,
      version: paperstackVersion,
      madeAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) as unknown,
      newestCoreMigrationAt: newestMigrationAt(),
      storage: 'local',
      files: 'included',
      counts: {
        organizations: 1,
        users: 1,
        documents: 2,
        versions: 3,
        versionFileBytes: 6000,
        thumbnails: 1,
        logos: 1,
        plugins: [],
        ocrLanguageFiles: 1,
      },
      secretsKeyFingerprint: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown,
    });
    expect(manifest.secretsKeyFingerprint).not.toContain(testSecretsKey.slice(0, 16));
    expect(file).toContain(String(manifest.madeAt).slice(0, 10));

    const summed = backup.entries
      .filter((entry) => !entry.endsWith('/') && !entry.endsWith('checksums.sha256'))
      .map((entry) => entry.slice(top.length + 1));
    expect(backup.text('checksums.sha256')).toBe(
      summed.map((entry) => `${sha256(backup.bytes(entry))}  ${entry}`).join('\n') + '\n',
    );
  });

  it('names every secret in settings.env, blank, and holds no secret value anywhere', async () => {
    const previousKey = 'ab'.repeat(32);
    const secrets = [
      's3-secret-value-4711',
      'smtp-secret-value-4711',
      'redis-secret-value-4711',
      'metrics-secret-value-4711',
      'sentry-key-value-4711',
    ];
    setup = backupSetup(harness.databaseUrl, harness.storageFolder, {
      SECRETS_PREVIOUS_KEYS: previousKey,
      STORAGE_S3_BUCKET: 'paperstack',
      STORAGE_S3_ACCESS_KEY_ID: 'GK-access-key-4711',
      STORAGE_S3_SECRET_ACCESS_KEY: secrets[0],
      SMTP_HOST: 'mail.example.com',
      SMTP_USERNAME: 'docs',
      SMTP_PASSWORD: secrets[1],
      SMTP_FROM_ADDRESS: 'docs@example.com',
      PUBLIC_URL: 'https://docs.example.com',
      UPLOAD_ALLOWED_TYPES: 'pdf, png',
      LOG_LEVEL: 'warn',
      METRICS_PORT: '9464',
      METRICS_TOKEN: secrets[3],
      SENTRY_DSN: `https://${String(secrets[4])}@bugs.example.com/1`,
      REDIS_URL: `redis://:${String(secrets[2])}@localhost:6379`,
    });
    await upload('Lease.pdf', realPdf(500));

    expect((await paperstack(['backup'], setup.env)).code).toBe(0);

    const [file = ''] = backupsIn(setup.backupsFolder);
    const backup = readBackup(join(setup.backupsFolder, file));
    expect(backup.text('settings.env').split('\n').slice(1)).toEqual([
      '# Only the settings that differ from the default. Copy the ones you need into your .env.',
      'STORAGE_S3_BUCKET=paperstack',
      'UPLOAD_ALLOWED_TYPES="pdf, png"',
      'LOG_LEVEL=warn',
      'METRICS_PORT=9464',
      'PUBLIC_URL=https://docs.example.com',
      'SMTP_HOST=mail.example.com',
      'SMTP_USERNAME=docs',
      'SMTP_FROM_ADDRESS=docs@example.com',
      '',
      '# Secrets are never in a backup: set each one again from where you keep it apart.',
      '# SECRETS_KEY=',
      '# SECRETS_PREVIOUS_KEYS=',
      '# STORAGE_S3_ACCESS_KEY_ID=',
      '# STORAGE_S3_SECRET_ACCESS_KEY=',
      '# SMTP_PASSWORD=',
      '# METRICS_TOKEN=',
      '# SENTRY_DSN=',
      '# DATABASE_URL=',
      '# REDIS_URL=',
      '',
    ]);
    const whole = readFileSync(join(setup.backupsFolder, file));
    for (const secret of [testSecretsKey, previousKey, 'GK-access-key-4711', ...secrets]) {
      expect(whole.includes(secret), secret).toBe(false);
    }
  });

  it('keeps a plugin secret only locked: its plain value is nowhere in the backup, nor in the opened database copy', async () => {
    const plain = 'plugin-secret-value-4711';
    const { organizationId, userId } = harness.owner;
    const [plugin] = await harness.sql(
      `insert into installed_plugins (organization_id, name, version, installed_by, installed_at)
       values ($1, 'keeper', '1.0.0', $2, now()) returning id`,
      [organizationId, userId],
    );
    const locked = new Secrets({ current: new SecretsKey(testSecretsKey), previous: [] }).lock(
      plain,
      { organizationId, plugin: 'keeper', key: 'apiKey' },
    );
    await harness.sql(
      `insert into plugin_secrets (installed_plugin_id, key, value, set_by, set_at)
       values ($1, 'apiKey', $2, $3, now())`,
      [plugin?.id, locked, userId],
    );

    expect((await paperstack(['backup'], setup.env)).code).toBe(0);

    const [file = ''] = backupsIn(setup.backupsFolder);
    expect(readFileSync(join(setup.backupsFolder, file)).includes(plain)).toBe(false);
    // The database copy is compressed: opened as SQL with pg_restore to read what it holds.
    const opened = execFileSync(
      'pg_restore',
      ['--data-only', '--table=plugin_secrets', '--file=-'],
      { input: readBackup(join(setup.backupsFolder, file)).bytes('database.dump'), env: setup.env },
    ).toString('utf8');
    expect(opened).toContain(locked);
    expect(opened).not.toContain(plain);
  });

  it('prints its result with --json and records "Backup made" by System from the command line', async () => {
    await upload('Lease.pdf', realPdf(500));

    const ran = await paperstack(['backup', '--json'], setup.env);

    expect(ran.code).toBe(0);
    expect(ran.err).toEqual([]);
    const [file = ''] = backupsIn(setup.backupsFolder);
    const bytes = statSync(join(setup.backupsFolder, file)).size;
    const result = JSON.parse(ran.out[0] ?? '') as Record<string, unknown>;
    expect(ran.out).toHaveLength(1);
    expect(result).toEqual({
      file,
      bytes,
      format: 1,
      version: paperstackVersion,
      madeAt: expect.any(String) as unknown,
      files: 'included',
      counts: expect.objectContaining({
        documents: 1,
        versions: 1,
        versionFileBytes: 500,
      }) as unknown,
      missingFiles: [],
    });
    const entries = await readAuditLog(harness.url, harness.cookie);
    expect(entries.filter(({ activity }) => activity !== 'document.uploaded')).toEqual([
      expect.objectContaining({
        activity: 'organization.backup_made',
        doer: expect.objectContaining({ kind: 'system' }) as unknown,
        subject: { kind: 'organization', id: harness.owner.organizationId, name: 'Acme Docs' },
        details: { file, bytes, files: 'included', missingFiles: 0 },
        fromCommandLine: true,
      }),
    ]);
  });

  it('names and lists a missing version file, a wrong SHA-256, a missing thumbnail and a missing logo, and ends with 3', async () => {
    const lease = await upload('Lease.pdf', realPdf(500));
    const invoice = await upload('Invoice.pdf', realPdf(600));
    await rm(join(harness.storageFolder, lease.key));
    await harness.sql(
      `update document_versions set sha256 = $2, thumbnail_key = storage_key || '-thumbnail' where storage_key = $1`,
      [invoice.key, 'b'.repeat(64)],
    );
    const logo = await logoClient(harness).upload(await solidPng(64, 64));
    const logoKey = `${harness.owner.organizationId}/logos/${logoIdOf(logo.body.logoUrl)}`;
    await rm(join(harness.storageFolder, logoKey));

    const ran = await paperstack(['backup'], setup.env);

    expect(ran.code).toBe(3);
    expect(ran.out).toHaveLength(1);
    expect(ran.err.slice(0, -1).sort()).toEqual([
      'warning: the file of version 1 of "Invoice" is damaged: its SHA-256 doesn\'t match',
      'warning: the file of version 1 of "Lease" is missing',
      'warning: the logo of Acme Docs is missing',
      'warning: the thumbnail of version 1 of "Invoice" is missing',
    ]);
    expect(ran.err.at(-1)).toBe(
      'warning: 4 files are missing or damaged; missing-files.json in the backup lists them.',
    );
    const [file = ''] = backupsIn(setup.backupsFolder);
    const listed = JSON.parse(
      readBackup(join(setup.backupsFolder, file)).text('missing-files.json'),
    ) as unknown[];
    expect(listed).toHaveLength(4);
    expect(listed).toEqual(
      expect.arrayContaining([
        {
          kind: 'version',
          storageKey: lease.key,
          document: 'Lease',
          version: 1,
          problem: 'missing',
        },
        {
          kind: 'version',
          storageKey: invoice.key,
          document: 'Invoice',
          version: 1,
          problem: 'damaged',
        },
        {
          kind: 'thumbnail',
          storageKey: `${invoice.key}-thumbnail`,
          document: 'Invoice',
          version: 1,
          problem: 'missing',
        },
        { kind: 'logo', storageKey: logoKey, organization: 'Acme Docs', problem: 'missing' },
      ]),
    );
  });

  it('refuses a second backup while one runs with backup_running, leaving nothing behind', async () => {
    const holder = new pg.Client({ connectionString: harness.databaseUrl });
    await holder.connect();
    await holder.query("select pg_advisory_lock(hashtextextended('paperstack:backup', 0))");
    try {
      expect(await paperstack(['backup'], setup.env)).toEqual({
        code: 1,
        out: [],
        err: ['error: another backup or a restore is running; try again once it has ended.'],
      });
      expect(await paperstack(['backup', '--json'], setup.env)).toMatchObject({
        code: 1,
        err: [expect.stringContaining('"code":"backup_running"')],
      });
      expect(backupsIn(setup.backupsFolder)).toEqual([]);
    } finally {
      await holder.end();
    }
  });
});

describe('paperstack backup with the api not running', () => {
  it('makes a backup straight from the database and storage', async () => {
    const database = await startTestDatabase();
    try {
      await migrateDatabase(database.getConnectionUri());
      await addOwner(database.getConnectionUri());
      const setup = backupSetup(database.getConnectionUri(), testStorageFolder());

      const ran = await paperstack(['backup'], setup.env);

      expect(ran.code).toBe(0);
      expect(backupsIn(setup.backupsFolder)).toEqual([expect.stringMatching(backupName)]);
    } finally {
      await database.stop();
    }
  });
});

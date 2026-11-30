// The backup's `settings.env` (ADR 0135): the PaperStack settings the api was given that differ
// from the default, in `.env` form, with every secret only named, commented out and blank.

/**
 * The settings whoever runs the server sets in `.env` and the api sees, in the order `.env.example`
 * lists them. Settings only the image sets (the folders inside the container), worker-only and
 * Compose-only settings are not recorded.
 */
const recorded = [
  'STORAGE_PROVIDER',
  'STORAGE_S3_ENDPOINT',
  'STORAGE_S3_REGION',
  'STORAGE_S3_BUCKET',
  'STORAGE_S3_FORCE_PATH_STYLE',
  'UPLOAD_MAX_SIZE_MB',
  'UPLOAD_ALLOWED_TYPES',
  'RATE_LIMIT_PER_MINUTE',
  'RATE_LIMIT_UPLOADS_PER_MINUTE',
  'RATE_LIMIT_SEARCH_PER_MINUTE',
  'RATE_LIMIT_SIGNED_OUT_PER_MINUTE',
  'AUDIT_LOG_KEEP_DAYS',
  'LOG_LEVEL',
  'METRICS_PORT',
  'PUBLIC_URL',
  'SMTP_HOST',
  'SMTP_SECURITY',
  'SMTP_PORT',
  'SMTP_USERNAME',
  'SMTP_FROM_ADDRESS',
  'SMTP_TLS_SKIP_VERIFY',
] as const;

/** The secrets a backup never holds: each is only named, to be set again by hand. */
const secretSettings = [
  'SECRETS_KEY',
  'SECRETS_PREVIOUS_KEYS',
  'STORAGE_S3_ACCESS_KEY_ID',
  'STORAGE_S3_SECRET_ACCESS_KEY',
  'SMTP_PASSWORD',
  'METRICS_TOKEN',
  'SENTRY_DSN',
  'DATABASE_URL',
  'REDIS_URL',
] as const;

/** `value` as `.env` takes it: bare when plain, otherwise in double quotes. */
function envValue(value: string): string {
  if (/^[\w./:@,*+-]*$/.test(value)) return value;
  return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\n', '\\n')}"`;
}

/** The text of `settings.env` for the settings in `env`, made by PaperStack `version` at `madeAt`. */
export function settingsFile(env: NodeJS.ProcessEnv, version: string, madeAt: Date): string {
  const set = recorded.flatMap((name) => {
    const value = env[name];
    return value === undefined || value === '' ? [] : [`${name}=${envValue(value)}`];
  });
  return [
    `# PaperStack's settings when this backup was made (${madeAt.toISOString()}, PaperStack ${version}).`,
    '# Only the settings that differ from the default. Copy the ones you need into your .env.',
    ...set,
    '',
    '# Secrets are never in a backup: set each one again from where you keep it apart.',
    ...secretSettings.map((name) => `# ${name}=`),
    '',
  ].join('\n');
}

/** A setting of a backup that differs from the api's now; a secret is only named (no value). */
export interface ChangedSetting {
  name: string;
  value: string | null;
}

/** A value as `settings.env` writes it, read back. */
function valueOf(written: string): string {
  if (!(written.length >= 2 && written.startsWith('"') && written.endsWith('"'))) return written;
  return written
    .slice(1, -1)
    .replaceAll(/\\(.)/g, (_, escaped: string) => (escaped === 'n' ? '\n' : escaped));
}

/**
 * The settings in the backup's `settings.env` text `file` whose value differs from the api's in
 * `env`, in `.env.example`'s order, followed by the secrets those settings need that the api
 * doesn't have (the SMTP password for an SMTP login), named only. Storage settings are never
 * among them: the restore put the files into the storage the api uses now, which is how an
 * install moves between local disk and S3 (or to another bucket).
 */
export function changedSettings(file: string, env: NodeJS.ProcessEnv): ChangedSetting[] {
  const inBackup = new Map<string, string>();
  for (const line of file.split('\n')) {
    const found = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (found?.[1] !== undefined) inBackup.set(found[1], valueOf(found[2] ?? ''));
  }
  const changed = recorded.flatMap((name) => {
    const value = inBackup.get(name);
    return name.startsWith('STORAGE_') || value === undefined || value === (env[name] ?? '')
      ? []
      : [{ name, value }];
  });
  const needed =
    inBackup.has('SMTP_USERNAME') &&
    changed.some(({ name }) => name.startsWith('SMTP_')) &&
    !env.SMTP_PASSWORD
      ? ['SMTP_PASSWORD']
      : [];
  return [...changed, ...needed.map((name) => ({ name, value: null }))];
}

/** `setting` as a line of `.env`, a secret left blank. */
export const envLine = ({ name, value }: ChangedSetting) =>
  `${name}=${value === null ? '' : envValue(value)}`;

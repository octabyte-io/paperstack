import { type ErrorReportSettings, sentryDsn, logLevelNames } from '@paperstack/error-reports';
import { z } from 'zod';
import {
  AllowedTypes,
  defaultAllowedTypes,
  type KnownType,
  knownTypeOf,
} from '../uploads/known-types.js';
import { SecretsKey, type SecretsKeys } from '../secrets/secrets.js';
import { localDoorSocketOf } from './local-door-socket.js';

const portMessage = 'must be a whole number from 0 to 65535';
const megabytesMessage = 'must be a whole number of megabytes, 1 or more';
const allowedTypesMessage =
  'must be file extensions separated by commas, such as pdf,docx,png, or * alone';
const requiredOnS3 = 'is required when STORAGE_PROVIDER is s3';

const secretsKeyHint = 'make one with `openssl rand -hex 32`';
const secretsKeyPattern = /^[0-9a-fA-F]{64}$/;

/** One megabyte as `UPLOAD_MAX_SIZE_MB` counts it. */
export const MEGABYTE = 1024 * 1024;

/** An empty value counts as not set, so blank lines copied from `.env.example` don't break boot. */
const unsetWhenEmpty = <Schema extends z.ZodType>(schema: Schema) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema);

/** A port setting as text: a whole number from 0 to 65535. */
const port = () =>
  z
    .string()
    .regex(/^\d{1,5}$/, portMessage)
    .transform(Number)
    .refine((value) => value <= 65535, portMessage);

const commonSchema = z.object({
  DATABASE_URL: z.url({
    protocol: /^postgres(ql)?$/,
    error: (issue) =>
      issue.input === undefined
        ? 'is required'
        : 'must be a postgres:// or postgresql:// connection URL',
  }),
  /**
   * The Redis-compatible server holding the job queues (Valkey in the install). A password may sit
   * in the URL; `rediss://` connects over TLS.
   */
  REDIS_URL: z.url({
    protocol: /^rediss?$/,
    error: (issue) =>
      issue.input === undefined ? 'is required' : 'must be a redis:// or rediss:// connection URL',
  }),
  PORT: port().default(3001),
  /** Where files are kept: on local disk (the default) or in an S3-compatible bucket. */
  STORAGE_PROVIDER: z.enum(['local', 's3'], { error: 'must be local or s3' }).default('local'),
  /** The largest file one upload may hold, in megabytes of 1024 × 1024 bytes. */
  UPLOAD_MAX_SIZE_MB: z
    .string()
    .regex(/^[1-9]\d*$/, megabytesMessage)
    .transform(Number)
    .refine((megabytes) => Number.isSafeInteger(megabytes * MEGABYTE), megabytesMessage)
    .default(100),
  /** Which types of file an upload may be, judged from its first bytes (ADR 0014). */
  UPLOAD_ALLOWED_TYPES: z.string().optional().transform(parseAllowedTypes),
  /**
   * The secrets key that locks every plugin secret (ADR 0060): required, with no default, and never
   * shown, not even in a refusal.
   */
  SECRETS_KEY: z
    .string({ error: `is required: ${secretsKeyHint}` })
    .min(1, { error: `is required: ${secretsKeyHint}`, abort: true })
    .regex(secretsKeyPattern, `must be exactly 64 hex characters: ${secretsKeyHint}`),
  /** Older secrets keys, separated by commas, that still unlock values locked under them. */
  SECRETS_PREVIOUS_KEYS: z.string().optional().transform(parsePreviousKeys),
  /**
   * The plugins folder (ADR 0064), read only at start-up; a relative path resolves against the
   * working folder. The api and the worker must have the same one.
   */
  PLUGINS_PATH: z.string({ error: 'is required' }).min(1, 'is required'),
  /**
   * The built-in plugins place (ADR 0118): the read-only folder inside the image holding the
   * plugins PaperStack ships, read at start-up beside the plugins folder. Not set (or empty) when
   * running from the repo, where every plugin is read from the plugins folder.
   */
  BUILT_IN_PLUGINS_PATH: unsetWhenEmpty(z.string().optional()),
  /** How much the logs say: errors only, warnings too, what happens (the default), or every detail. */
  LOG_LEVEL: unsetWhenEmpty(
    z.enum(logLevelNames, { error: 'must be error, warn, info or debug' }).default('info'),
  ),
  /**
   * The port the api and the worker each serve Prometheus metrics on, inside their own container
   * (ADR 0144); metrics are off while it is not set or empty.
   */
  METRICS_PORT: unsetWhenEmpty(port().optional()),
  /** What a scraper must send as `Authorization: Bearer <token>`; never logged. */
  METRICS_TOKEN: unsetWhenEmpty(z.string().optional()),
  /** The admin's own tracker that unexpected errors are reported to (ADR 0127); off while not set or empty. */
  SENTRY_DSN: unsetWhenEmpty(sentryDsn.optional()),
});

/** Where metrics are served, and the token a scraper must send; absent while metrics are off. */
export interface MetricsSettings {
  port: number;
  token?: string;
}

/** The metrics settings out of the checked `METRICS_PORT` and `METRICS_TOKEN`. */
const metricsOf = (settings: {
  METRICS_PORT?: number;
  METRICS_TOKEN?: string;
}): MetricsSettings | undefined =>
  settings.METRICS_PORT === undefined
    ? undefined
    : { port: settings.METRICS_PORT, token: settings.METRICS_TOKEN };

/** The error report settings out of the checked `SENTRY_DSN`, naming the environment from `NODE_ENV`. */
const errorReportsOf = (
  dsn: Omit<ErrorReportSettings, 'environment'> | undefined,
  env: NodeJS.ProcessEnv,
): ErrorReportSettings | undefined => dsn && { ...dsn, environment: env.NODE_ENV || 'production' };

/** `SECRETS_PREVIOUS_KEYS`: keys separated by commas, ignoring spaces; none when not set or blank. */
function parsePreviousKeys(value: string | undefined, context: z.RefinementCtx): string[] {
  const trimmed = value?.trim() ?? '';
  if (trimmed === '') return [];
  const previous = trimmed.split(',').map((part) => part.trim());
  if (previous.some((key) => !secretsKeyPattern.test(key))) {
    context.addIssue(
      `each key must be exactly 64 hex characters, separated by commas: ${secretsKeyHint}`,
    );
    return z.NEVER;
  }
  return previous;
}

/** The secrets keys out of the checked `SECRETS_KEY` and `SECRETS_PREVIOUS_KEYS`. */
function secretsKeysOf(keys: {
  SECRETS_KEY: string;
  SECRETS_PREVIOUS_KEYS: string[];
}): SecretsKeys {
  return {
    current: new SecretsKey(keys.SECRETS_KEY),
    previous: keys.SECRETS_PREVIOUS_KEYS.map((key) => new SecretsKey(key)),
  };
}

/**
 * `UPLOAD_ALLOWED_TYPES`: file extensions separated by commas, each a known type, ignoring capitals,
 * spaces and a leading dot; a lone `*` for any file; the default list when not set or blank.
 * Duplicates and aliases (`jpg,jpeg`) count once, in the order first listed.
 */
function parseAllowedTypes(value: string | undefined, context: z.RefinementCtx): AllowedTypes {
  const trimmed = value?.trim() ?? '';
  if (trimmed === '') return defaultAllowedTypes;
  if (trimmed === '*') return AllowedTypes.any;
  const extensions = trimmed.split(',').map((part) => part.trim().replace(/^\./, '').toLowerCase());
  if (extensions.some((extension) => extension === '' || extension === '*')) {
    context.addIssue(allowedTypesMessage);
    return z.NEVER;
  }
  const allowed: KnownType[] = [];
  for (const extension of extensions) {
    const type = knownTypeOf(extension);
    if (type) allowed.push(type);
    else
      context.addIssue(
        `unknown type "${extension}"; see "Allowed file types" on the Storage page of the Server guide for the types you can list`,
      );
  }
  return AllowedTypes.of(allowed);
}

/** Read only when `STORAGE_PROVIDER` is `local`. */
const localSchema = z
  .object({
    /** Folder where files are kept; a relative path resolves against the api's working folder. */
    STORAGE_LOCAL_PATH: z.string({ error: 'is required' }).min(1, 'is required'),
  })
  .transform((local) => ({ provider: 'local' as const, localPath: local.STORAGE_LOCAL_PATH }));

/** Read only when `STORAGE_PROVIDER` is `s3`. */
const s3Schema = z
  .object({
    STORAGE_S3_ACCESS_KEY_ID: unsetWhenEmpty(z.string({ error: requiredOnS3 })),
    /** A light check that catches typos; the storage itself has the final word. */
    STORAGE_S3_BUCKET: unsetWhenEmpty(
      z
        .string({ error: requiredOnS3 })
        .regex(
          /^[a-z0-9.-]{3,63}$/,
          'must be 3 to 63 characters: lowercase letters, digits, dots and dashes',
        ),
    ),
    /** Not set means Amazon S3. */
    STORAGE_S3_ENDPOINT: unsetWhenEmpty(
      z.url({ protocol: /^https?$/, error: 'must be an http:// or https:// URL' }).optional(),
    ),
    STORAGE_S3_FORCE_PATH_STYLE: unsetWhenEmpty(
      z.enum(['true', 'false'], { error: 'must be true or false' }).default('false'),
    ),
    STORAGE_S3_REGION: unsetWhenEmpty(z.string().default('us-east-1')),
    STORAGE_S3_SECRET_ACCESS_KEY: unsetWhenEmpty(z.string({ error: requiredOnS3 })),
  })
  .transform((s3) => ({
    provider: 's3' as const,
    s3: {
      endpoint: s3.STORAGE_S3_ENDPOINT,
      region: s3.STORAGE_S3_REGION,
      bucket: s3.STORAGE_S3_BUCKET,
      accessKeyId: s3.STORAGE_S3_ACCESS_KEY_ID,
      secretAccessKey: s3.STORAGE_S3_SECRET_ACCESS_KEY,
      forcePathStyle: s3.STORAGE_S3_FORCE_PATH_STYLE === 'true',
    },
  }));

/** Where the api keeps files; one storage at a time (ADR 0009). */
type StorageSettings = z.output<typeof localSchema> | z.output<typeof s3Schema>;

const requiredOnEmail = 'is required when SMTP_HOST is set';
const smtpPortMessage = 'must be a whole number from 1 to 65535';
const publicUrlMessage = 'must be an http:// or https:// address with no path';

/** The usual port for each way of securing the connection; the port never picks the security. */
const defaultSmtpPorts = { starttls: 587, tls: 465, none: 25 } as const;

/**
 * The public address as scheme, host and port only, without a trailing slash; `undefined` for
 * anything else, such as a path, query, fragment or username.
 */
function parsePublicUrl(value: string): string | undefined {
  if (!URL.canParse(value) || value.includes('?') || value.includes('#')) return undefined;
  const url = new URL(value);
  const plain =
    (url.protocol === 'http:' || url.protocol === 'https:') &&
    url.username === '' &&
    url.password === '' &&
    url.pathname === '/';
  return plain ? url.origin : undefined;
}

/**
 * The install's `PUBLIC_URL` in `env`, read as the api reads it, or nothing while it isn't set
 * (or isn't an address the api would start with).
 */
export const publicUrlOf = (env: NodeJS.ProcessEnv): string | undefined =>
  env.PUBLIC_URL === undefined || env.PUBLIC_URL === ''
    ? undefined
    : parsePublicUrl(env.PUBLIC_URL);

const publicUrlValue = z.string({ error: requiredOnEmail }).transform((value, context) => {
  const publicUrl = parsePublicUrl(value);
  if (publicUrl === undefined) context.addIssue(publicUrlMessage);
  return publicUrl ?? z.NEVER;
});

/** Checked whenever set; required only while email is on, since links in emails start with it. */
const publicUrlSchema = (required: boolean) =>
  z.object({
    PUBLIC_URL: unsetWhenEmpty(required ? publicUrlValue : publicUrlValue.optional()),
  });

/**
 * Username and password come as a pair. Checked even while other email settings are bad: both
 * are plain optional strings, so they are always read by the time this runs.
 */
const requiredWith = (missing: 'SMTP_USERNAME' | 'SMTP_PASSWORD', set: typeof missing) => ({
  path: [missing],
  message: `is required when ${set} is set`,
  when: () => true,
});

/** Read only when `SMTP_HOST` is set; while it is empty, email is off. */
const emailSchema = z
  .object({
    SMTP_HOST: z.string(),
    SMTP_SECURITY: unsetWhenEmpty(
      z
        .enum(['starttls', 'tls', 'none'], { error: 'must be starttls, tls or none' })
        .default('starttls'),
    ),
    SMTP_PORT: unsetWhenEmpty(
      z
        .string()
        .regex(/^\d{1,5}$/, smtpPortMessage)
        .transform(Number)
        .refine((port) => port >= 1 && port <= 65535, smtpPortMessage)
        .optional(),
    ),
    SMTP_USERNAME: unsetWhenEmpty(z.string().optional()),
    /** Never logged and never in an error message. */
    SMTP_PASSWORD: unsetWhenEmpty(z.string().optional()),
    /** A bare address: the sender name is always the organization's name. */
    SMTP_FROM_ADDRESS: unsetWhenEmpty(
      z.email({
        error: (issue) =>
          issue.input === undefined
            ? requiredOnEmail
            : 'must be a plain email address such as docs@acme.com; the sender name is the organization name',
      }),
    ),
    SMTP_TLS_SKIP_VERIFY: unsetWhenEmpty(
      z.enum(['true', 'false'], { error: 'must be true or false' }).default('false'),
    ),
  })
  .refine(
    (email) => email.SMTP_USERNAME === undefined || email.SMTP_PASSWORD !== undefined,
    requiredWith('SMTP_PASSWORD', 'SMTP_USERNAME'),
  )
  .refine(
    (email) => email.SMTP_PASSWORD === undefined || email.SMTP_USERNAME !== undefined,
    requiredWith('SMTP_USERNAME', 'SMTP_PASSWORD'),
  )
  .transform((email) => ({
    host: email.SMTP_HOST,
    security: email.SMTP_SECURITY,
    port: email.SMTP_PORT ?? defaultSmtpPorts[email.SMTP_SECURITY],
    /** Whether the port came from the security mode rather than `SMTP_PORT`. */
    portIsDefault: email.SMTP_PORT === undefined,
    /** Both or neither: a relay inside the network may take mail without them. */
    auth:
      email.SMTP_USERNAME === undefined || email.SMTP_PASSWORD === undefined
        ? undefined
        : { username: email.SMTP_USERNAME, password: email.SMTP_PASSWORD },
    fromAddress: email.SMTP_FROM_ADDRESS,
    tlsSkipVerify: email.SMTP_TLS_SKIP_VERIFY === 'true',
  }));

/** How the api reaches its mail server; present only while email is set up. */
export type EmailSettings = z.output<typeof emailSchema>;

const perMinuteMessage = 'must be a whole number, 0 or more';

/** One flood limit group's number a minute: `fallback` unless set; empty counts as not set. */
const perMinute = (fallback: number) =>
  unsetWhenEmpty(
    z
      .string()
      .regex(/^\d+$/, perMinuteMessage)
      .transform(Number)
      .refine(Number.isSafeInteger, perMinuteMessage)
      .default(fallback),
  );

/** The flood limit's numbers (api only); `0` turns that group off. */
const floodLimitSchema = z
  .object({
    /** Requests a minute per signed-in user, beyond uploads and searches. */
    RATE_LIMIT_PER_MINUTE: perMinute(1000),
    /** Uploads a minute per signed-in user, refilling a jar of 10 times this. */
    RATE_LIMIT_UPLOADS_PER_MINUTE: perMinute(100),
    /** Searches a minute per signed-in user. */
    RATE_LIMIT_SEARCH_PER_MINUTE: perMinute(120),
    /** Requests a minute per IP from visitors who aren't signed in. */
    RATE_LIMIT_SIGNED_OUT_PER_MINUTE: perMinute(300),
  })
  .transform((limits) => ({
    general: limits.RATE_LIMIT_PER_MINUTE,
    uploads: limits.RATE_LIMIT_UPLOADS_PER_MINUTE,
    search: limits.RATE_LIMIT_SEARCH_PER_MINUTE,
    signedOut: limits.RATE_LIMIT_SIGNED_OUT_PER_MINUTE,
  }));

/** How many requests a minute each flood limit group lets through; 0 means that group is off. */
export type FloodLimitSettings = z.output<typeof floodLimitSchema>;

const keepDaysMessage =
  'must be a whole number of days, 1 or more, or empty to keep entries forever';

/** How many days of audit entries the api keeps (api only, ADR 0030); not set or empty means forever. */
const auditLogSchema = z.object({
  AUDIT_LOG_KEEP_DAYS: unsetWhenEmpty(
    z
      .string()
      .regex(/^[1-9]\d*$/, keepDaysMessage)
      .transform(Number)
      .refine(Number.isSafeInteger, keepDaysMessage)
      .optional(),
  ),
});

export type Settings = Omit<
  z.output<typeof commonSchema>,
  | 'STORAGE_PROVIDER'
  | 'SECRETS_KEY'
  | 'SECRETS_PREVIOUS_KEYS'
  | 'METRICS_PORT'
  | 'METRICS_TOKEN'
  | 'SENTRY_DSN'
> & {
  /** Error reports are sent exactly when this is present (`SENTRY_DSN` is set). */
  errorReports?: ErrorReportSettings;
  /** Metrics are served exactly when this is present (`METRICS_PORT` is set). */
  metrics?: MetricsSettings;
  storage: StorageSettings;
  /** The secrets key and the previous ones; only the secrets module reads their bytes. */
  secretsKeys: SecretsKeys;
  floodLimits: FloodLimitSettings;
  /** Days of audit entries kept; not set means forever. */
  auditLogKeepDays?: number;
  /** Email is set up exactly when this is present (`SMTP_HOST` is set). */
  email?: EmailSettings;
  /**
   * The public address (ADR 0012), for links made outside a browser request; always present
   * while email is set up.
   */
  publicUrl?: string;
  /** The local-only door's socket file (ADR 0087), see `localDoorSocketOf`. */
  localDoorSocket: string;
};

/** Thrown at boot when any setting is missing or invalid; its message lists every problem. */
export class InvalidSettingsError extends Error {
  constructor(problems: string[]) {
    super(['Invalid settings:', ...problems.map((problem) => `  - ${problem}`)].join('\n'));
    this.name = 'InvalidSettingsError';
  }
}

/** The schema for the storage asked for; none while `STORAGE_PROVIDER` itself is invalid. */
function storageSchema(provider: string | undefined) {
  if (provider === undefined || provider === 'local') return localSchema;
  if (provider === 's3') return s3Schema;
  return undefined;
}

/** Every problem the parse results found, one line each, sorted, for {@link InvalidSettingsError}. */
function problemsIn(results: ({ error?: z.ZodError } | undefined)[]): InvalidSettingsError {
  const issues = results.flatMap((result) => result?.error?.issues ?? []);
  return new InvalidSettingsError(
    issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .sort((a, b) => a.localeCompare(b)),
  );
}

/** Reads the api's settings from environment variables, failing with every problem at once. */
export function loadSettings(env: NodeJS.ProcessEnv): Settings {
  const emailOn = env.SMTP_HOST !== undefined && env.SMTP_HOST !== '';
  const common = commonSchema.safeParse(env);
  const storage = storageSchema(env.STORAGE_PROVIDER)?.safeParse(env);
  const email = emailOn ? emailSchema.safeParse(env) : undefined;
  const publicUrl = publicUrlSchema(emailOn).safeParse(env);
  const floodLimits = floodLimitSchema.safeParse(env);
  const auditLog = auditLogSchema.safeParse(env);
  if (
    !common.success ||
    !storage?.success ||
    email?.success === false ||
    !publicUrl.success ||
    !floodLimits.success ||
    !auditLog.success
  ) {
    throw problemsIn([common, storage, email, publicUrl, floodLimits, auditLog]);
  }
  const {
    DATABASE_URL,
    REDIS_URL,
    PORT,
    UPLOAD_MAX_SIZE_MB,
    UPLOAD_ALLOWED_TYPES,
    PLUGINS_PATH,
    BUILT_IN_PLUGINS_PATH,
    LOG_LEVEL,
  } = common.data;
  return {
    LOG_LEVEL,
    DATABASE_URL,
    REDIS_URL,
    PORT,
    PLUGINS_PATH,
    BUILT_IN_PLUGINS_PATH,
    UPLOAD_MAX_SIZE_MB,
    UPLOAD_ALLOWED_TYPES,
    storage: storage.data,
    secretsKeys: secretsKeysOf(common.data),
    floodLimits: floodLimits.data,
    auditLogKeepDays: auditLog.data.AUDIT_LOG_KEEP_DAYS,
    email: email?.data,
    publicUrl: publicUrl.data.PUBLIC_URL,
    localDoorSocket: localDoorSocketOf(env),
    metrics: metricsOf(common.data),
    errorReports: errorReportsOf(common.data.SENTRY_DSN, env),
  };
}

/**
 * The folders only `paperstack backup` and `restore` read (ADR 0135), which the image points at
 * its mounts: the backups folder (`BACKUPS_FOLDER` on the server) and the OCR languages folder.
 */
const backupsPath = z.string({ error: 'is required' }).min(1, 'is required');
const backupFoldersSchema = z.object({
  BACKUPS_PATH: backupsPath,
  OCR_LANGUAGES_PATH: z.string({ error: 'is required' }).min(1, 'is required'),
});

/** Where backups are written, and the OCR languages folder a backup holds. */
export interface BackupFolders {
  backups: string;
  ocrLanguages: string;
}

/** Reads the folders a backup needs from environment variables, failing with every problem at once. */
export function loadBackupFolders(env: NodeJS.ProcessEnv): BackupFolders {
  const folders = backupFoldersSchema.safeParse(env);
  if (!folders.success) throw problemsIn([folders]);
  return { backups: folders.data.BACKUPS_PATH, ocrLanguages: folders.data.OCR_LANGUAGES_PATH };
}

/**
 * Reads the backups folder alone from environment variables: where `paperstack export` saves a
 * ZIP by default (ADR 0150).
 */
export function loadBackupsFolder(env: NodeJS.ProcessEnv): string {
  const folder = z.object({ BACKUPS_PATH: backupsPath }).safeParse(env);
  if (!folder.success) throw problemsIn([folder]);
  return folder.data.BACKUPS_PATH;
}

const concurrencyMessage = 'must be a whole number, 1 or more';

/** How many jobs of one kind the worker runs at once: 2 unless set; empty counts as not set. */
const concurrency = () =>
  unsetWhenEmpty(
    z
      .string()
      .regex(/^[1-9]\d*$/, concurrencyMessage)
      .transform(Number)
      .refine(Number.isSafeInteger, concurrencyMessage)
      .default(2),
  );

const pluginMemoryMessage = 'must be a whole number of megabytes, 64 or more';

/**
 * The most memory each plugin's process may take, in MB (ADR 0070): 256 unless set; empty counts
 * as not set. Below 64, Node itself can't start in it.
 */
const pluginMemory = unsetWhenEmpty(
  z
    .string()
    .regex(/^\d+$/, pluginMemoryMessage)
    .transform(Number)
    .refine((megabytes) => Number.isSafeInteger(megabytes) && megabytes >= 64, pluginMemoryMessage)
    .default(256),
);

const apiUrlMessage = 'must be an http:// or https:// address, such as http://api:3001';

/**
 * The api's private address, which plugins' `ctx.api` calls (ADR 0078): the api on this machine
 * unless set; empty counts as not set.
 */
const apiInternalUrl = unsetWhenEmpty(
  z
    .url({ protocol: /^https?$/, error: apiUrlMessage })
    .transform((url) => url.replace(/\/+$/, ''))
    .default('http://127.0.0.1:3001'),
);

/**
 * The worker's settings: only the database, the storage, the queue server, the secrets keys, the plugins folder and built-in place, how many thumbnails
 * it makes and file texts it reads at once, how much memory each plugin's process may take, how many job items of one plugin run at once,
 * the api's private address its plugins call, how much the logs say, where it serves metrics and where it sends error reports.
 * It never sends email or makes links, so it carries no such settings.
 */
const workerSchema = commonSchema
  .pick({
    DATABASE_URL: true,
    REDIS_URL: true,
    STORAGE_PROVIDER: true,
    SECRETS_KEY: true,
    SECRETS_PREVIOUS_KEYS: true,
    PLUGINS_PATH: true,
    BUILT_IN_PLUGINS_PATH: true,
    LOG_LEVEL: true,
    METRICS_PORT: true,
    METRICS_TOKEN: true,
    SENTRY_DSN: true,
  })
  .extend({
    /** How many thumbnails the worker makes at once. */
    THUMBNAIL_CONCURRENCY: concurrency(),
    /** How many file texts the worker reads at once. */
    TEXT_CONCURRENCY: concurrency(),
    /** The most memory each plugin's process may take, in MB. */
    PLUGIN_MEMORY_MB: pluginMemory,
    /** How many job items of one plugin run at once, across all workers. */
    PLUGIN_JOB_CONCURRENCY: concurrency(),
    /** The api's private address, which plugins call. */
    API_INTERNAL_URL: apiInternalUrl,
  });

export type WorkerSettings = Pick<
  Settings,
  | 'DATABASE_URL'
  | 'REDIS_URL'
  | 'PLUGINS_PATH'
  | 'BUILT_IN_PLUGINS_PATH'
  | 'LOG_LEVEL'
  | 'storage'
  | 'secretsKeys'
  | 'metrics'
  | 'errorReports'
> & {
  THUMBNAIL_CONCURRENCY: number;
  TEXT_CONCURRENCY: number;
  PLUGIN_MEMORY_MB: number;
  PLUGIN_JOB_CONCURRENCY: number;
  API_INTERNAL_URL: string;
};

/** Reads the worker's settings from environment variables, failing with every problem at once. */
export function loadWorkerSettings(env: NodeJS.ProcessEnv): WorkerSettings {
  const worker = workerSchema.safeParse(env);
  const storage = storageSchema(env.STORAGE_PROVIDER)?.safeParse(env);
  if (!worker.success || !storage?.success) throw problemsIn([worker, storage]);
  const {
    DATABASE_URL,
    REDIS_URL,
    PLUGINS_PATH,
    BUILT_IN_PLUGINS_PATH,
    THUMBNAIL_CONCURRENCY,
    TEXT_CONCURRENCY,
    PLUGIN_MEMORY_MB,
    PLUGIN_JOB_CONCURRENCY,
    API_INTERNAL_URL,
    LOG_LEVEL,
  } = worker.data;
  return {
    LOG_LEVEL,
    DATABASE_URL,
    REDIS_URL,
    PLUGINS_PATH,
    BUILT_IN_PLUGINS_PATH,
    THUMBNAIL_CONCURRENCY,
    TEXT_CONCURRENCY,
    PLUGIN_MEMORY_MB,
    PLUGIN_JOB_CONCURRENCY,
    API_INTERNAL_URL,
    storage: storage.data,
    secretsKeys: secretsKeysOf(worker.data),
    metrics: metricsOf(worker.data),
    errorReports: errorReportsOf(worker.data.SENTRY_DSN, env),
  };
}

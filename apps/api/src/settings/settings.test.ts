import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApi } from '../start-api.js';
import { loadSettings } from './settings.js';
import {
  queryTestDatabase,
  startEmptyTestDatabase,
  type TestDatabase,
} from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';

const malformedTypes =
  'must be file extensions separated by commas, such as pdf,docx,png, or * alone';

describe('booting with bad settings', () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await startEmptyTestDatabase();
  });

  afterAll(async () => {
    await database.stop();
  });

  it('fails and lists a missing DATABASE_URL, PLUGINS_PATH, REDIS_URL, SECRETS_KEY and STORAGE_LOCAL_PATH together with an invalid PORT', async () => {
    await expect(startApi({ PORT: 'not-a-port' })).rejects.toThrow(
      /^Invalid settings:\n {2}- DATABASE_URL: .+\n {2}- PLUGINS_PATH: is required\n {2}- PORT: .+\n {2}- REDIS_URL: is required\n {2}- SECRETS_KEY: is required: make one with `openssl rand -hex 32`\n {2}- STORAGE_LOCAL_PATH: is required$/,
    );
  });

  it('fails on an empty PLUGINS_PATH', async () => {
    await expect(
      startApi(testApiEnv(database.getConnectionUri(), { PLUGINS_PATH: '' })),
    ).rejects.toThrow(/^Invalid settings:\n {2}- PLUGINS_PATH: is required$/);
  });

  it('stops start-up on a LOG_LEVEL that is not error, warn, info or debug, naming it', async () => {
    await expect(
      startApi(testApiEnv(database.getConnectionUri(), { LOG_LEVEL: 'verbose' })),
    ).rejects.toThrow(/^Invalid settings:\n {2}- LOG_LEVEL: must be error, warn, info or debug$/);
  });

  it('stops start-up on a METRICS_PORT that is not a port, naming it', async () => {
    await expect(
      startApi(testApiEnv(database.getConnectionUri(), { METRICS_PORT: 'on' })),
    ).rejects.toThrow(
      /^Invalid settings:\n {2}- METRICS_PORT: must be a whole number from 0 to 65535$/,
    );
  });

  it('fails and lists an invalid DATABASE_URL together with an invalid PORT', async () => {
    await expect(
      startApi(testApiEnv('mysql://localhost/paperstack', { PORT: '70000' })),
    ).rejects.toThrow(/^Invalid settings:\n {2}- DATABASE_URL: .+\n {2}- PORT: .+$/);
  });

  it.each([
    ['zero', '0'],
    ['negative', '-5'],
    ['a decimal', '1.5'],
    ['text', 'lots'],
  ])('fails on an UPLOAD_MAX_SIZE_MB that is %s', async (_, value) => {
    await expect(
      startApi(testApiEnv(database.getConnectionUri(), { UPLOAD_MAX_SIZE_MB: value })),
    ).rejects.toThrow(
      /^Invalid settings:\n {2}- UPLOAD_MAX_SIZE_MB: must be a whole number of megabytes, 1 or more$/,
    );
  });

  it.each([
    ['zero', '0'],
    ['negative', '-30'],
    ['a decimal', '7.5'],
    ['text', 'forever'],
  ])('fails on an AUDIT_LOG_KEEP_DAYS that is %s', async (_, value) => {
    await expect(
      startApi(testApiEnv(database.getConnectionUri(), { AUDIT_LOG_KEEP_DAYS: value })),
    ).rejects.toThrow(
      /^Invalid settings:\n {2}- AUDIT_LOG_KEEP_DAYS: must be a whole number of days, 1 or more, or empty to keep entries forever$/,
    );
  });

  it.each([
    [
      'an unknown type',
      'pdf,docz',
      'unknown type "docz"; see "Allowed file types" on the Storage page of the Server guide for the types you can list',
    ],
    ['a stray comma', 'pdf,,docx', malformedTypes],
    ['a trailing comma', 'pdf,', malformedTypes],
    ['only commas', ' , ,', malformedTypes],
    ['* mixed with other types', '*,pdf', malformedTypes],
  ])('fails on an UPLOAD_ALLOWED_TYPES with %s', async (_, value, message) => {
    await expect(
      startApi(testApiEnv(database.getConnectionUri(), { UPLOAD_ALLOWED_TYPES: value })),
    ).rejects.toThrow(`Invalid settings:\n  - UPLOAD_ALLOWED_TYPES: ${message}`);
  });

  it('names every unknown type in UPLOAD_ALLOWED_TYPES', async () => {
    await expect(
      startApi(testApiEnv(database.getConnectionUri(), { UPLOAD_ALLOWED_TYPES: 'docz,pdf,exel' })),
    ).rejects.toThrow(
      [
        'Invalid settings:',
        '  - UPLOAD_ALLOWED_TYPES: unknown type "docz"; see "Allowed file types" on the Storage page of the Server guide for the types you can list',
        '  - UPLOAD_ALLOWED_TYPES: unknown type "exel"; see "Allowed file types" on the Storage page of the Server guide for the types you can list',
      ].join('\n'),
    );
  });

  it('fails on a STORAGE_PROVIDER that is neither local nor s3', async () => {
    await expect(
      startApi(testApiEnv(database.getConnectionUri(), { STORAGE_PROVIDER: 'disk' })),
    ).rejects.toThrow(/^Invalid settings:\n {2}- STORAGE_PROVIDER: must be local or s3$/);
  });

  it('fails on s3 and lists a missing bucket and keys together, counting empty values as not set', async () => {
    await expect(
      startApi(
        testApiEnv(database.getConnectionUri(), {
          STORAGE_PROVIDER: 's3',
          STORAGE_S3_BUCKET: '',
          STORAGE_S3_SECRET_ACCESS_KEY: '',
        }),
      ),
    ).rejects.toThrow(
      new RegExp(
        [
          '^Invalid settings:',
          '  - STORAGE_S3_ACCESS_KEY_ID: is required when STORAGE_PROVIDER is s3',
          '  - STORAGE_S3_BUCKET: is required when STORAGE_PROVIDER is s3',
          '  - STORAGE_S3_SECRET_ACCESS_KEY: is required when STORAGE_PROVIDER is s3$',
        ].join('\n'),
      ),
    );
  });

  it('fails on s3 and lists a bad bucket name, endpoint and path-style value with an invalid PORT, never showing the secret key', async () => {
    const failure: unknown = await startApi(
      testApiEnv(database.getConnectionUri(), {
        PORT: 'not-a-port',
        STORAGE_PROVIDER: 's3',
        STORAGE_S3_BUCKET: 'My_Bucket',
        STORAGE_S3_ENDPOINT: 'ftp://storage.example',
        STORAGE_S3_FORCE_PATH_STYLE: 'yes',
        STORAGE_S3_ACCESS_KEY_ID: 'access-key',
        STORAGE_S3_SECRET_ACCESS_KEY: 'very-secret-key',
      }),
    ).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    const { message } = failure as Error;
    expect(message).toMatch(
      new RegExp(
        [
          '^Invalid settings:',
          '  - PORT: .+',
          '  - STORAGE_S3_BUCKET: must be 3 to 63 characters: lowercase letters, digits, dots and dashes',
          '  - STORAGE_S3_ENDPOINT: must be an http:// or https:// URL',
          '  - STORAGE_S3_FORCE_PATH_STYLE: must be true or false$',
        ].join('\n'),
      ),
    );
    expect(message).not.toContain('very-secret-key');
  });

  it('ignores S3 settings, even bad ones, when STORAGE_PROVIDER is local', async () => {
    await expect(
      startApi(
        testApiEnv(database.getConnectionUri(), {
          PORT: 'not-a-port',
          STORAGE_PROVIDER: 'local',
          STORAGE_S3_BUCKET: 'Not A Bucket',
          STORAGE_S3_ENDPOINT: 'not a url',
          STORAGE_S3_FORCE_PATH_STYLE: 'maybe',
        }),
      ),
    ).rejects.toThrow(/^Invalid settings:\n {2}- PORT: [^\n]+$/);
  });

  it('fails with email on and lists a half-filled username and password, a missing From address and a missing PUBLIC_URL, never showing the password', async () => {
    const failure: unknown = await startApi(
      testApiEnv(database.getConnectionUri(), {
        SMTP_HOST: 'smtp.acme.com',
        SMTP_PASSWORD: 'very-secret-password',
        SMTP_FROM_ADDRESS: '',
      }),
    ).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    const { message } = failure as Error;
    expect(message).toBe(
      [
        'Invalid settings:',
        '  - PUBLIC_URL: is required when SMTP_HOST is set',
        '  - SMTP_FROM_ADDRESS: is required when SMTP_HOST is set',
        '  - SMTP_USERNAME: is required when SMTP_PASSWORD is set',
      ].join('\n'),
    );
    expect(message).not.toContain('very-secret-password');
  });

  it('fails with email on and lists a bad security, port, skip-verify, From address and PUBLIC_URL together', async () => {
    await expect(
      startApi(
        testApiEnv(database.getConnectionUri(), {
          SMTP_HOST: 'smtp.acme.com',
          SMTP_SECURITY: 'ssl',
          SMTP_PORT: '70000',
          SMTP_USERNAME: 'docs@acme.com',
          SMTP_FROM_ADDRESS: '"Acme Docs" <docs@acme.com>',
          SMTP_TLS_SKIP_VERIFY: 'yes',
          PUBLIC_URL: 'ftp://docs.acme.com',
        }),
      ),
    ).rejects.toThrow(
      new RegExp(
        [
          '^Invalid settings:',
          '  - PUBLIC_URL: must be an http:// or https:// address with no path',
          '  - SMTP_FROM_ADDRESS: must be a plain email address such as docs@acme.com; the sender name is the organization name',
          '  - SMTP_PASSWORD: is required when SMTP_USERNAME is set',
          '  - SMTP_PORT: must be a whole number from 1 to 65535',
          '  - SMTP_SECURITY: must be starttls, tls or none',
          '  - SMTP_TLS_SKIP_VERIFY: must be true or false$',
        ].join('\n'),
      ),
    );
  });

  it.each([
    ['a path', 'https://docs.acme.com/paperstack'],
    ['a query', 'https://docs.acme.com?x=1'],
    ['a fragment', 'https://docs.acme.com#top'],
    ['no scheme', 'docs.acme.com'],
    ['a username', 'https://admin@docs.acme.com'],
  ])('fails on a PUBLIC_URL with %s, even while email is off', async (_, value) => {
    await expect(
      startApi(testApiEnv(database.getConnectionUri(), { PUBLIC_URL: value })),
    ).rejects.toThrow(
      /^Invalid settings:\n {2}- PUBLIC_URL: must be an http:\/\/ or https:\/\/ address with no path$/,
    );
  });

  it('runs no migration when any setting is invalid', async () => {
    const databaseUrl = database.getConnectionUri();

    await expect(
      startApi(testApiEnv(databaseUrl, { PORT: 'not-a-port', STORAGE_PROVIDER: 's3' })),
    ).rejects.toThrow(/- PORT: (.|\n)+- STORAGE_S3_BUCKET: /);

    expect(
      await queryTestDatabase(databaseUrl, "select to_regnamespace('drizzle') as schema"),
    ).toEqual([{ schema: null }]);
  });

  it('starts with email off, ignoring other SMTP settings, even bad ones, while SMTP_HOST is empty', async () => {
    const api = await startApi(
      testApiEnv(database.getConnectionUri(), {
        SMTP_HOST: '',
        SMTP_SECURITY: 'ssl',
        SMTP_PORT: 'not-a-port',
        SMTP_USERNAME: 'only-the-username',
        SMTP_FROM_ADDRESS: 'PaperStack <docs@acme.com>',
        SMTP_TLS_SKIP_VERIFY: 'maybe',
      }),
    );
    await api.close();
  });
});

describe('loading email settings', () => {
  const env = (overrides: NodeJS.ProcessEnv) =>
    testApiEnv('postgres://localhost/paperstack', {
      SMTP_HOST: 'smtp.acme.com',
      SMTP_FROM_ADDRESS: 'docs@acme.com',
      PUBLIC_URL: 'https://docs.acme.com',
      ...overrides,
    });

  it('leaves email off and keeps no public address while SMTP_HOST and PUBLIC_URL are empty', () => {
    const settings = loadSettings(env({ SMTP_HOST: '', PUBLIC_URL: '' }));

    expect(settings.email).toBeUndefined();
    expect(settings.publicUrl).toBeUndefined();
  });

  it.each([
    [undefined, 'starttls', 587],
    ['starttls', 'starttls', 587],
    ['tls', 'tls', 465],
    ['none', 'none', 25],
  ])('uses the usual port for SMTP_SECURITY %s', (security, expectedSecurity, expectedPort) => {
    expect(loadSettings(env({ SMTP_SECURITY: security })).email).toEqual({
      host: 'smtp.acme.com',
      security: expectedSecurity,
      port: expectedPort,
      portIsDefault: true,
      auth: undefined,
      fromAddress: 'docs@acme.com',
      tlsSkipVerify: false,
    });
  });

  it('takes a set port as is, never guessing the security from it, and reads the login and skip-verify', () => {
    expect(
      loadSettings(
        env({
          SMTP_PORT: '465',
          SMTP_USERNAME: 'docs@acme.com',
          SMTP_PASSWORD: 'app-password',
          SMTP_TLS_SKIP_VERIFY: 'true',
        }),
      ).email,
    ).toMatchObject({
      security: 'starttls',
      port: 465,
      portIsDefault: false,
      auth: { username: 'docs@acme.com', password: 'app-password' },
      tlsSkipVerify: true,
    });
  });

  it.each([
    ['https://docs.acme.com/', 'https://docs.acme.com'],
    ['http://paperstack.lan:8080/', 'http://paperstack.lan:8080'],
  ])('drops the trailing slash from PUBLIC_URL %s', (value, expected) => {
    expect(loadSettings(env({ PUBLIC_URL: value })).publicUrl).toBe(expected);
    expect(loadSettings(env({ SMTP_HOST: '', PUBLIC_URL: value })).publicUrl).toBe(expected);
  });
});

describe('loading the allowed upload types', () => {
  /** The allowed types by their first extension, in order; `*` when any file is allowed. */
  const allowedExtensions = (value: string | undefined) => {
    const allowed = loadSettings(
      testApiEnv('postgres://localhost/paperstack', { UPLOAD_ALLOWED_TYPES: value }),
    ).UPLOAD_ALLOWED_TYPES;
    return allowed.toList()?.map((type) => type.extensions[0]) ?? '*';
  };

  const defaultExtensions = [
    'pdf',
    'jpg',
    'png',
    'gif',
    'webp',
    'tiff',
    'heic',
    'bmp',
    'docx',
    'xlsx',
    'pptx',
    'doc',
    'xls',
    'ppt',
    'odt',
    'ods',
    'odp',
    'txt',
    'csv',
    'md',
  ];

  it.each([
    ['not set', undefined],
    ['empty', ''],
    ['only spaces', '  '],
  ])('allows the 20 default types when UPLOAD_ALLOWED_TYPES is %s', (_, value) => {
    expect(allowedExtensions(value)).toEqual(defaultExtensions);
  });

  it('ignores capitals, spaces and a leading dot', () => {
    expect(allowedExtensions(' .PDF , Png,.docx ')).toEqual(['pdf', 'png', 'docx']);
  });

  it('takes duplicates and aliases quietly as one type each', () => {
    expect(allowedExtensions('pdf,jpeg,PDF,jpg,tif,tiff')).toEqual(['pdf', 'jpg', 'tiff']);
  });

  it('takes types that are known but not in the default list', () => {
    expect(allowedExtensions('svg,zip,exe,mp4')).toEqual(['svg', 'zip', 'exe', 'mp4']);
  });

  it('allows any file with a lone *', () => {
    expect(allowedExtensions(' * ')).toBe('*');
  });
});

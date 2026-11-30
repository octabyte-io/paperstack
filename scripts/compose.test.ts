// Checks the install's compose.yaml as Docker Compose itself reads it (`docker compose config`), so YAML
// anchors and merges are resolved exactly as on a self-hoster's server.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

interface Service {
  image?: string;
  build?: { context: string; dockerfile: string };
  command?: string[];
  environment?: Record<string, string>;
  volumes?: {
    type: string;
    source?: string;
    target: string;
    read_only?: boolean;
    bind?: { create_host_path?: boolean };
  }[];
  depends_on?: Record<string, { condition: string }>;
  healthcheck?: { test: string[]; start_period?: string };
  ports?: { target: number; published?: string; host_ip?: string }[];
  profiles?: string[];
  restart?: string;
  stop_grace_period?: string;
}

const root = fileURLToPath(new URL('..', import.meta.url));

/**
 * The compose `files` as compose resolves them with no `.env` and nothing set, as on a fresh
 * install: compose.yaml alone by default.
 */
function installConfig(files: readonly string[] = ['compose.yaml']): Record<string, Service> {
  const fileArgs = files.flatMap((file) => ['--file', file]);
  const result = spawnSync(
    'docker',
    ['compose', '--env-file', '/dev/null', ...fileArgs, 'config', '--format', 'json'],
    {
      cwd: root,
      encoding: 'utf8',
      // Only what docker needs to run: a developer's own settings must not leak into the result.
      env: Object.fromEntries(
        ['PATH', 'HOME', 'DOCKER_HOST', 'DOCKER_CONFIG', 'DOCKER_CONTEXT'].flatMap((name) =>
          process.env[name] === undefined ? [] : [[name, process.env[name]]],
        ),
      ),
    },
  );
  if (result.status !== 0) throw new Error(`docker compose config: ${result.stderr}`);
  const { services } = JSON.parse(result.stdout) as { services: Record<string, Service> };
  // Newer Compose versions write out a bind mount's default, `create_host_path: true` (make the folder when
  // it's missing), which older ones leave out: it is dropped so both read the same.
  for (const service of Object.values(services))
    for (const volume of service.volumes ?? [])
      if (volume.bind?.create_host_path === true) delete volume.bind.create_host_path;
  return services;
}

describe('the install compose.yaml', () => {
  const services = installConfig();
  const api = services.api;
  const worker = services.worker;

  it('runs the worker from the api image with the worker start command', () => {
    expect(worker?.image).toBe(api?.image);
    // Same build, so `docker compose up --build` from a clone builds the one image for both.
    expect(worker?.build).toEqual(api?.build);
    expect(worker?.command).toEqual(['node', 'dist/worker/main.js']);
  });

  it('gives the worker only the database, storage, queue, secrets key, concurrency, plugin memory, api address, log level, metrics and error report settings', () => {
    const storage = Object.keys(api?.environment ?? {}).filter((name) =>
      name.startsWith('STORAGE_'),
    );

    expect(Object.keys(worker?.environment ?? {}).sort()).toEqual(
      [
        'DATABASE_URL',
        'REDIS_URL',
        'SECRETS_KEY',
        'SECRETS_PREVIOUS_KEYS',
        'THUMBNAIL_CONCURRENCY',
        'TEXT_CONCURRENCY',
        'PLUGIN_MEMORY_MB',
        'PLUGIN_JOB_CONCURRENCY',
        'API_INTERNAL_URL',
        'LOG_LEVEL',
        'METRICS_PORT',
        'METRICS_TOKEN',
        'SENTRY_DSN',
        ...storage,
      ].sort(),
    );
    for (const name of [
      'DATABASE_URL',
      'REDIS_URL',
      'SECRETS_KEY',
      'SECRETS_PREVIOUS_KEYS',
      ...storage,
    ]) {
      expect(worker?.environment?.[name]).toBe(api?.environment?.[name]);
    }
    expect(storage).toContain('STORAGE_PROVIDER');
    // Plugins call the api over the private network, at the address web uses.
    expect(worker?.environment?.API_INTERNAL_URL).toBe(services.web?.environment?.API_INTERNAL_URL);
    expect(api?.environment).not.toHaveProperty('THUMBNAIL_CONCURRENCY');
    expect(api?.environment).not.toHaveProperty('TEXT_CONCURRENCY');
    expect(api?.environment).not.toHaveProperty('PLUGIN_MEMORY_MB');
    expect(api?.environment).not.toHaveProperty('PLUGIN_JOB_CONCURRENCY');
    expect(api?.environment).toHaveProperty('RATE_LIMIT_SIGNED_OUT_PER_MINUTE');
    expect(api?.environment).toHaveProperty('AUDIT_LOG_KEEP_DAYS');
  });

  it('mounts the files volume where the api has it', () => {
    const files = api?.volumes?.find((volume) => volume.target === '/var/lib/paperstack/files');

    expect(files).toBeDefined();
    expect(worker?.volumes).toContainEqual(files);
  });

  /** The bind mount of the folder `name` next to compose.yaml at `target`, read-only or not. */
  const folderMount = (name: string, target: string, readOnly: boolean) => ({
    type: 'bind',
    source: fileURLToPath(new URL(`../${name}`, import.meta.url)),
    target,
    ...(readOnly && { read_only: true }),
    bind: {},
  });

  it('mounts the plugins folder next to compose.yaml at the same path in the api and the worker, writable in the api only', () => {
    const target = '/var/lib/paperstack/plugins';

    expect(api?.volumes?.find((volume) => volume.target === target)).toEqual(
      folderMount('plugins', target, false),
    );
    expect(worker?.volumes?.find((volume) => volume.target === target)).toEqual(
      folderMount('plugins', target, true),
    );
  });

  it('mounts the ocr-languages folder next to compose.yaml as Tesseract’s added languages, read-only in the worker, writable in the api, nowhere else', () => {
    const extra = '/usr/share/tessdata/extra';

    expect(worker?.volumes?.find((volume) => volume.target === extra)).toEqual(
      folderMount('ocr-languages', extra, true),
    );
    expect(api?.volumes?.find((volume) => volume.target === extra)).toEqual(
      folderMount('ocr-languages', extra, false),
    );
    for (const [name, service] of Object.entries(services)) {
      if (name === 'worker' || name === 'api') continue;
      const mounted = (service.volumes ?? []).filter(
        (volume) => volume.target === extra || (volume.source ?? '').endsWith('ocr-languages'),
      );
      expect(mounted, name).toEqual([]);
    }
  });

  it('mounts the backups folder next to compose.yaml writable in the api only, where the image’s BACKUPS_PATH points', () => {
    const target = '/var/lib/paperstack/backups';
    const dockerfile = readFileSync(join(root, 'apps/api/Dockerfile'), 'utf8');

    expect(api?.volumes?.find((volume) => volume.target === target)).toEqual(
      folderMount('backups', target, false),
    );
    expect(dockerfile).toContain(`BACKUPS_PATH=${target}`);
    expect(dockerfile).toContain('OCR_LANGUAGES_PATH=/usr/share/tessdata/extra');
    for (const [name, service] of Object.entries(services)) {
      if (name === 'api') continue;
      expect(
        (service.volumes ?? []).filter((volume) => (volume.source ?? '').endsWith('backups')),
        name,
      ).toEqual([]);
    }
  });

  it('starts the worker once the api has migrated and the queue server is healthy', () => {
    expect(worker?.depends_on?.api?.condition).toBe('service_healthy');
    expect(worker?.depends_on?.valkey?.condition).toBe('service_healthy');
    expect(worker?.restart).toBe('unless-stopped');
  });

  it('gives a running job up to 40 s to finish when the worker stops', () => {
    expect(worker?.stop_grace_period).toBe('40s');
  });

  it('gives the api up to an hour to start, so a long upgrade never stops the worker and web from starting', () => {
    expect(api?.healthcheck?.start_period).toBe('1h0m0s');
    expect(api?.restart).toBe('unless-stopped');
  });

  it('checks the worker health address the way it checks the api', () => {
    const check = worker?.healthcheck?.test ?? [];

    expect(check.slice(0, 3)).toEqual(['CMD', 'node', '-e']);
    expect(check[3]).toBe(
      api?.healthcheck?.test[3]?.replace('127.0.0.1:3001/api/ready', '127.0.0.1:3002/health'),
    );
  });

  it('hands the api and the worker an empty SECRETS_KEY unless set, so both refuse to start without one', () => {
    expect(api?.environment?.SECRETS_KEY).toBe('');
    expect(worker?.environment?.SECRETS_KEY).toBe('');
  });

  it('hands TRUSTED_PROXIES to web, empty (the default list) unless set', () => {
    expect(services.web?.environment?.TRUSTED_PROXIES).toBe('');
  });

  it('hands LOG_LEVEL to web, the api and the worker, empty (info) unless set', () => {
    for (const service of [services.web, api, worker])
      expect(service?.environment?.LOG_LEVEL).toBe('');
  });

  it('hands SENTRY_DSN to web, the api and the worker, empty (error reports off) unless set', () => {
    for (const service of [services.web, api, worker])
      expect(service?.environment?.SENTRY_DSN).toBe('');
  });

  it('hands METRICS_PORT and METRICS_TOKEN to the api and the worker, empty (off) unless set, and never to web', () => {
    for (const service of [api, worker]) {
      expect(service?.environment?.METRICS_PORT).toBe('');
      expect(service?.environment?.METRICS_TOKEN).toBe('');
    }
    expect(services.web?.environment).not.toHaveProperty('METRICS_PORT');
  });

  it('publishes no port of the api or the worker, so their metrics port stays on the private network', () => {
    for (const service of [api, worker]) expect(service?.ports).toBeUndefined();
  });
});

describe.each([
  {
    name: 'fake-ai',
    what: 'AI’s fake AI server',
    folder: 'plugins/ai/testing',
    file: 'serve-fake-ai.ts',
    published: '8998',
  },
  {
    name: 'fake-sentry',
    what: 'the api’s fake Sentry-format receiver',
    folder: 'apps/api/src/testing/fake-sentry',
    file: 'serve-fake-sentry.ts',
    published: '8996',
  },
])('the smoke stack’s $name (compose.smoke.yaml)', ({ name, what, folder, file, published }) => {
  const fake = installConfig(['compose.yaml', 'compose.smoke.yaml'])[name];

  it(`runs ${what} with plain Node from the image the api image is built on`, () => {
    const dockerfile = readFileSync(join(root, 'apps/api/Dockerfile'), 'utf8');
    const runtime = /^FROM (\S+) AS runtime$/m.exec(dockerfile)?.[1];

    expect(fake?.image).toBe(runtime);
    expect(fake?.command).toEqual(['node', `/fake/${file}`]);
    expect(fake?.volumes).toEqual([
      expect.objectContaining({ source: join(root, folder), target: '/fake' }),
    ]);
    expect(fake?.volumes?.[0]?.read_only).toBe(true);
    expect(existsSync(join(root, folder, file))).toBe(true);
  });

  it('starts with the smoke stack, in no profile, and checks its control address for health', () => {
    expect(fake?.profiles).toBeUndefined();
    expect(fake?.healthcheck?.test.join(' ')).toContain('http://127.0.0.1:8080/fake/received');
  });

  it(`publishes its control address on this computer only, on 127.0.0.1:${published}`, () => {
    expect(fake?.ports).toEqual([
      expect.objectContaining({ target: 8080, published, host_ip: '127.0.0.1' }),
    ]);
  });
});

// Checks the Compose file `paperstack dev` writes as Docker Compose itself reads it (`docker compose
// config`), against the repo's own compose.yaml and compose.dev.yaml read the same way.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runDocker } from './docker.js';
import { devPackageVersion } from './package-version.js';
import { runPaperstackCommand } from './paperstack.js';
import { recordingDocker } from './test-docker.js';
import { helloProject, removeProject, writeProject } from './test-projects.js';

interface Service {
  image?: string;
  pull_policy?: string;
  environment?: Record<string, string>;
  volumes?: { type: string; source?: string; target: string; read_only?: boolean }[];
  ports?: { host_ip?: string; published?: string; target: number }[];
}

interface Config {
  name: string;
  services: Record<string, Service>;
  volumes?: Record<string, { name: string }>;
}

async function composeConfig(file: string): Promise<Config> {
  const result = await runDocker([
    'compose',
    '--env-file',
    '/dev/null',
    '--file',
    file,
    'config',
    '--format',
    'json',
  ]);
  if (result.exitCode !== 0) throw new Error(`docker compose config: ${result.stderr}`);
  return JSON.parse(result.stdout) as Config;
}

const repoFile = (name: string) => fileURLToPath(new URL(`../../../${name}`, import.meta.url));

describe('the Compose file paperstack dev writes', () => {
  let folder = '';
  let config: Config;
  let install: Config;
  let repoDev: Config;

  beforeAll(async () => {
    folder = await writeProject(helloProject());
    const code = await runPaperstackCommand(
      ['dev', '--port', '4310', '--mail-port', '4311'],
      {},
      { out: () => undefined, err: () => undefined },
      { folder, docker: recordingDocker().docker, stop: AbortSignal.abort() },
    );
    expect(code).toBe(0);
    [config, install, repoDev] = await Promise.all([
      composeConfig(join(folder, '.paperstack', 'compose.yaml')),
      composeConfig(repoFile('compose.yaml')),
      composeConfig(repoFile('compose.dev.yaml')),
    ]);
  });

  afterAll(async () => {
    await removeProject(folder);
  });

  it('is its own Compose project, named after the plugin, with its own data', () => {
    expect(config.name).toBe('paperstack-dev-hello');
    expect(
      Object.values(config.volumes ?? {})
        .map((volume) => volume.name)
        .sort(),
    ).toEqual([
      'paperstack-dev-hello_files',
      'paperstack-dev-hello_postgres',
      'paperstack-dev-hello_valkey',
    ]);
  });

  it('runs Postgres, Valkey and Mailpit at the same tags as the repo’s Compose files', () => {
    expect(config.services.postgres?.image).toBe(install.services.postgres?.image);
    expect(config.services.postgres?.image).toBe(repoDev.services.postgres?.image);
    expect(config.services.valkey?.image).toBe(install.services.valkey?.image);
    expect(config.services.mailpit?.image).toBe(repoDev.services.mailpit?.image);
  });

  it('runs the published api, worker and web images at the SDK’s version, pulling only a missing one', () => {
    const { api, worker, web } = config.services;

    expect(api?.image).toBe(`ghcr.io/octabyte-io/paperstack-api:${devPackageVersion}`);
    expect(worker?.image).toBe(api?.image);
    expect(web?.image).toBe(`ghcr.io/octabyte-io/paperstack-web:${devPackageVersion}`);
    for (const service of [api, worker, web]) expect(service?.pull_policy).toBe('missing');
  });

  it('mounts the built plugin folder read-only in the api and the worker', () => {
    const plugin = {
      type: 'bind',
      source: join(folder, 'build', 'hello'),
      target: '/var/lib/paperstack/plugins/hello',
      read_only: true,
    };

    expect(config.services.api?.volumes).toContainEqual(plugin);
    expect(config.services.worker?.volumes).toContainEqual(plugin);
  });

  it('publishes only web and Mailpit’s page, both on 127.0.0.1', () => {
    const published = Object.entries(config.services).flatMap(([name, service]) =>
      (service.ports ?? []).map((port) => ({ name, ...port })),
    );

    expect(published).toEqual([
      expect.objectContaining({
        name: 'mailpit',
        host_ip: '127.0.0.1',
        published: '4311',
        target: 8025,
      }),
      expect.objectContaining({
        name: 'web',
        host_ip: '127.0.0.1',
        published: '4310',
        target: 3000,
      }),
    ]);
  });

  it('sends the api’s mail to Mailpit, with links to the web address', () => {
    const api = config.services.api?.environment;

    expect(api?.SMTP_HOST).toBe('mailpit');
    expect(api?.SMTP_PORT).toBe('1025');
    expect(api?.SMTP_SECURITY).toBe('none');
    expect(api?.PUBLIC_URL).toBe('http://127.0.0.1:4310');
  });

  it('gives the api and the worker the same fixed secrets key', () => {
    const key = config.services.api?.environment?.SECRETS_KEY;

    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(config.services.worker?.environment?.SECRETS_KEY).toBe(key);
  });
});

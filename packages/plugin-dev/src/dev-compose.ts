// The Compose file `paperstack dev` runs: a full local PaperStack from the published images around
// one plugin project. Written to the project's `.paperstack/compose.yaml` on every run, so a new
// version of this package brings every change a new PaperStack needs (ADR 0094).

/** What the dev stack is made for. */
export interface DevStack {
  /** The plugin's name: its built folder and part of the Compose project's name. */
  pluginName: string;
  /** The PaperStack version whose images run: the installed SDK's. */
  version: string;
  /** The port web is published on, on 127.0.0.1. */
  port: number;
  /** The port Mailpit's page is published on, on 127.0.0.1. */
  mailPort: number;
}

/** The api image, which both the api and the worker run. */
export const apiImage = (version: string) => `ghcr.io/octabyte-io/paperstack-api:${version}`;

/**
 * The secrets key of every dev stack: fixed and public, so it locks nothing worth keeping. A dev
 * stack holds only throwaway data and is reachable from this computer only.
 */
const devSecretsKey = 'de7de7de7de7de7de7de7de7de7de7de7de7de7de7de7de7de7de7de7de7de7d';

const database = 'postgres://paperstack:paperstack@postgres:5432/paperstack';

/** A container health check that asks a local address with Node and passes on a 2xx answer. */
function nodeHealthCheck(url: string) {
  return {
    test: [
      'CMD',
      'node',
      '-e',
      `fetch('${url}').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))`,
    ],
    interval: '3s',
    timeout: '5s',
    retries: 20,
    start_period: '30s',
  };
}

const quickCheck = { interval: '2s', timeout: '5s', retries: 30 };

/** The address a port published by the dev stack is reached at from this computer. */
export const localAddress = (port: number) => `http://127.0.0.1:${String(port)}`;

/** The Compose file for `stack`, as the text of `.paperstack/compose.yaml`. */
export function devComposeFile(stack: DevStack): string {
  // The project's built plugin folder, relative to `.paperstack/` where the file is written.
  const plugin = {
    type: 'bind',
    source: `../build/${stack.pluginName}`,
    target: `/var/lib/paperstack/plugins/${stack.pluginName}`,
    read_only: true,
  };
  const files = { type: 'volume', source: 'files', target: '/var/lib/paperstack/files' };
  const shared = {
    DATABASE_URL: database,
    REDIS_URL: 'redis://valkey:6379',
    SECRETS_KEY: devSecretsKey,
  };
  const compose = {
    name: `paperstack-dev-${stack.pluginName}`,
    services: {
      postgres: {
        image: 'postgres:18-alpine',
        environment: {
          POSTGRES_USER: 'paperstack',
          POSTGRES_PASSWORD: 'paperstack',
          POSTGRES_DB: 'paperstack',
        },
        volumes: [{ type: 'volume', source: 'postgres', target: '/var/lib/postgresql' }],
        healthcheck: {
          test: ['CMD-SHELL', 'pg_isready -U paperstack -d paperstack'],
          ...quickCheck,
        },
      },
      valkey: {
        image: 'valkey/valkey:9-alpine',
        command: ['valkey-server', '--appendonly', 'yes', '--maxmemory-policy', 'noeviction'],
        volumes: [{ type: 'volume', source: 'valkey', target: '/data' }],
        healthcheck: { test: ['CMD', 'valkey-cli', 'ping'], ...quickCheck },
      },
      // Catches every email the api sends; nothing is kept when it restarts.
      mailpit: {
        image: 'axllent/mailpit:v1.31.5',
        ports: [`127.0.0.1:${String(stack.mailPort)}:8025`],
        healthcheck: { test: ['CMD', '/mailpit', 'readyz'], ...quickCheck },
      },
      api: {
        image: apiImage(stack.version),
        pull_policy: 'missing',
        environment: {
          ...shared,
          PUBLIC_URL: localAddress(stack.port),
          SMTP_HOST: 'mailpit',
          SMTP_PORT: '1025',
          SMTP_SECURITY: 'none',
          SMTP_FROM_ADDRESS: 'paperstack@example.com',
        },
        volumes: [files, plugin],
        depends_on: {
          postgres: { condition: 'service_healthy' },
          valkey: { condition: 'service_started' },
        },
        healthcheck: nodeHealthCheck('http://127.0.0.1:3001/api/ready'),
      },
      worker: {
        image: apiImage(stack.version),
        pull_policy: 'missing',
        command: ['node', 'dist/worker/main.js'],
        environment: { ...shared, API_INTERNAL_URL: 'http://api:3001' },
        volumes: [files, plugin],
        depends_on: {
          api: { condition: 'service_healthy' },
          valkey: { condition: 'service_healthy' },
        },
        healthcheck: nodeHealthCheck('http://127.0.0.1:3002/health'),
      },
      web: {
        image: `ghcr.io/octabyte-io/paperstack-web:${stack.version}`,
        pull_policy: 'missing',
        environment: { API_INTERNAL_URL: 'http://api:3001' },
        depends_on: { api: { condition: 'service_healthy' } },
        ports: [`127.0.0.1:${String(stack.port)}:3000`],
        healthcheck: nodeHealthCheck('http://127.0.0.1:3000/status'),
      },
    },
    // Named after the project by Compose, so each plugin project keeps its own data.
    volumes: { postgres: {}, valkey: {}, files: {} },
  };
  // JSON is YAML too, and needs no YAML library.
  return [
    '# Written by paperstack dev on every run: changes made here are lost.',
    JSON.stringify(compose, null, 2),
    '',
  ].join('\n');
}

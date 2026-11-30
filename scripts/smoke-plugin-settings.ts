// Plugin settings in `pnpm smoke` (scripts/smoke.ts), on the built images, through the web port. The
// api and the worker each refuse to start without `SECRETS_KEY`. With Auto-tag on, the owner renames
// its PDF tag to "Scans" and a fresh PDF is tagged "Scans". The owner installs the test-only
// Settings check (scripts/smoke-plugins.ts) and saves its signature and its API key, a secret that
// never comes back. After the api and the worker restart, the plain values are kept and the secret
// still set; turning Settings check on runs its onEnable hook in the worker, which unlocks the
// secret with the environment's key (its log line holds the secret's SHA-256 and never the secret),
// and neither log holds the secret. Then it is turned off and uninstalled.
import { createHash, randomBytes } from 'node:crypto';
import { realPdf } from '@paperstack/config/test-files';
import { settingsReportPrefix } from '@paperstack/config/settings-check-plugin';
import { type ComposeResult, composeOutput } from './smoke-compose.ts';
import { isAutoTagged } from './smoke-plugin-events.ts';
import { uploadOnce as upload } from './smoke-file-texts.ts';
import { expectEqual, get, patch, post, remove, step } from './smoke-http.ts';

/** Runs `docker compose` on the smoke project with its output captured, whether or not it fails. */
type Compose = (args: string[]) => Promise<ComposeResult>;

const autoTag = '/api/v1/plugins/auto-tag';
const settingsCheck = '/api/v1/plugins/settings-check';

/** The API key the owner saves on Settings check: fresh each run, so no log could hold it before. */
const apiKey = `smoke-key-${randomBytes(16).toString('hex')}`;
const signature = 'Smoke signature';

/** A plugin's settings as `GET …/settings` answers them. */
interface SettingsAnswer {
  missingRequired: string[];
  settings: { key: string; type: string; value?: unknown; state?: string }[];
}

/** Plugin `path`'s settings, read as `cookie`. */
async function settingsOf(cookie: string, path: string): Promise<SettingsAnswer> {
  const answer = await get(`${path}/settings`, cookie);
  expectEqual(answer.status, 200, `GET ${path}/settings status`);
  if (answer.body.includes(apiKey)) throw new Error(`GET ${path}/settings holds the API key`);
  return JSON.parse(answer.body) as SettingsAnswer;
}

/** Each plain setting's saved value, and each secret's state, by key. */
const shown = ({ settings }: SettingsAnswer, keys: string[]) =>
  Object.fromEntries(
    settings
      .filter(({ key }) => keys.includes(key))
      .map(({ key, type, value, state }) => [key, type === 'secret' ? state : value]),
  );

/** Saves `settings` for plugin `path` as `cookie`; the answer never holds the API key. */
async function save(cookie: string, path: string, settings: Record<string, unknown>) {
  const saved = await patch(`${path}/settings`, { settings }, cookie);
  expectEqual(saved.status, 200, `PATCH ${path}/settings status`);
  if (saved.body.includes(apiKey)) throw new Error(`PATCH ${path}/settings holds the API key`);
  return JSON.parse(saved.body) as SettingsAnswer;
}

/** The api and the worker, each started on its own without `SECRETS_KEY`, refuse to start, naming it. */
export async function secretsKeyIsRequired(compose: Compose): Promise<void> {
  for (const service of ['api', 'worker']) {
    await step(`the ${service} refuses to start without SECRETS_KEY`, async () => {
      const started = await compose([
        'run',
        '--rm',
        '-T',
        '--no-deps',
        '-e',
        'SECRETS_KEY=',
        service,
      ]);
      const printed = started.stdout + started.stderr;
      expectEqual(
        {
          failed: started.status !== 0,
          named: printed.includes('SECRETS_KEY: is required: make one with `openssl rand -hex 32`'),
        },
        { failed: true, named: true },
        `the ${service}'s start`,
      );
    });
  }
}

/**
 * With Auto-tag on, its PDF tag renamed to "Scans" tags a fresh PDF "Scans"; then Settings check
 * is installed and its signature and API key saved, the key shown only as set.
 */
export async function pluginSettingsAreSaved(cookie: string): Promise<void> {
  await step(`PATCH ${autoTag}/settings renames the PDF tag to Scans`, async () => {
    const saved = await save(cookie, autoTag, { pdfTag: 'Scans' });
    expectEqual(shown(saved, ['pdfTag']), { pdfTag: 'Scans' }, 'saved PDF tag');
  });
  const pdf = await upload(cookie, { name: 'smoke-scans.pdf', bytes: realPdf(3072) });
  await isAutoTagged(cookie, pdf, 'Scans', 'a PDF uploaded once the PDF tag is Scans');

  await step(
    `POST ${settingsCheck}/install installs Settings check, still off`,
    async () => {
      const installed = await post(`${settingsCheck}/install`, {}, cookie);
      expectEqual(installed.status, 200, `POST ${settingsCheck}/install status`);
    },
    0,
  );
  await step(
    `PATCH ${settingsCheck}/settings saves the signature and the API key, shown only as set`,
    async () => {
      const saved = await save(cookie, settingsCheck, { signature, apiKey });
      expectEqual(
        { ...shown(saved, ['signature', 'apiKey']), missing: saved.missingRequired },
        { signature, apiKey: 'set', missing: [] },
        'saved settings',
      );
    },
    0,
  );
}

/** One `ctx.settings` report Settings check logged: the hook or job that ran, and its secrets' SHA-256s. */
export interface SettingsReport {
  run: string;
  secrets: Record<string, unknown>;
}

/** The `ctx.settings` reports Settings check logged in the worker log `log`, as the plugin wrote them. */
export function settingsReportsIn(log: string): SettingsReport[] {
  return log
    .split('\n')
    .map(messageOf)
    .filter((message) => message.startsWith(`${settingsReportPrefix}{`))
    .map((message) => JSON.parse(message.slice(settingsReportPrefix.length)) as SettingsReport);
}

/** The message of one line of `docker compose logs`: the JSON log entry's, or the line itself. */
function messageOf(line: string): string {
  try {
    const entry = JSON.parse(line.slice(line.indexOf('{'))) as { message?: unknown };
    return typeof entry.message === 'string' ? entry.message : line;
  } catch {
    return line;
  }
}

/** The `ctx.settings` reports Settings check logged in the smoke stack's worker. */
const settingsReports = async () =>
  settingsReportsIn(await composeOutput('logs', '--no-color', 'worker'));

/**
 * After the api and the worker restart, the PDF tag is still Scans, the signature kept and the API
 * key still set. Turned on, Settings check's onEnable hook gets the API key unlocked with the
 * environment's key; no log holds it. Then it is turned off and uninstalled.
 */
export async function pluginSettingsOutliveRestart(cookie: string): Promise<void> {
  await step('the plugin settings are kept, the API key still set, after the restart', async () => {
    expectEqual(
      {
        ...shown(await settingsOf(cookie, autoTag), ['pdfTag']),
        ...shown(await settingsOf(cookie, settingsCheck), ['signature', 'apiKey']),
      },
      { pdfTag: 'Scans', signature, apiKey: 'set' },
      'settings',
    );
  });
  await step(
    `POST ${settingsCheck}/enable turns Settings check on, its onEnable hook passing`,
    async () => {
      const enabled = await post(`${settingsCheck}/enable`, { approvedScopes: [] }, cookie);
      expectEqual(enabled.status, 200, `POST ${settingsCheck}/enable status`);
      expectEqual((JSON.parse(enabled.body) as { state: string }).state, 'enabled', 'state');
    },
    0,
  );
  await step('the onEnable run got the API key, unlocked with the environment key', async () => {
    // The newest: the browser demo turned it on before, with a key of its own.
    const onEnable = (await settingsReports()).filter(({ run }) => run === 'onEnable').at(-1);
    expectEqual(
      onEnable?.secrets['apiKey'],
      { sha256: createHash('sha256').update(apiKey).digest('hex'), type: 'string' },
      'the API key in onEnable',
    );
  });
  await step('neither the api log nor the worker log holds the API key', async () => {
    const logs = await composeOutput('logs', '--no-color', 'api', 'worker');
    if (logs.includes(apiKey)) throw new Error('a log holds the API key');
  });
  await step(
    `POST ${settingsCheck}/disable, then DELETE ${settingsCheck}, turn it off and uninstall it`,
    async () => {
      const disabled = await post(`${settingsCheck}/disable`, {}, cookie);
      expectEqual(disabled.status, 200, `POST ${settingsCheck}/disable status`);
      const uninstalled = await remove(settingsCheck, cookie);
      expectEqual(uninstalled.status, 204, `DELETE ${settingsCheck} status`);
    },
    0,
  );
}

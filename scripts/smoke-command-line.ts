// The command-line pass of `pnpm smoke` (scripts/smoke.ts): a second, short-lived Compose project
// from the same built images, with its own empty database and a throwaway plugins folder holding
// only Auto-tag by file type, set up and run with `docker compose exec api paperstack` alone, never
// the setup code (the smoke stack keeps its web setup with the setup code). In order:
// `paperstack setup --password-stdin` makes Sara Khan the Owner (a second run is refused), then
// `plugin list`, `install auto-tag`, `enable auto-tag --approve=<its scopes>` (refused without
// approval when no terminal is attached), `disable` and `remove`; after each, its `--json` is what
// the api answers Settings → Plugins, and the audit log shows each change by Sara, marked "via the
// command line". A wrong name and a missing `--as` each give their one-line error. Then
// `plugin settings` on the test-only Settings check (with a pick-several list added) shows its
// defaults; `--set` of the list and a toggle saves, its `--json` the api's own answer; `--reset`
// brings the toggle's default back; a secret given with `--secret-stdin` is set, and the audit log
// shows those changes by Sara, marked "via the command line". The wiring
// holds: `paperstack plugin list` in the worker and under `docker compose run --rm api` is refused
// with "start the api"; the door's socket file opens only for the app's user and is absent from
// the web and worker containers; neither the setup password nor the secret is in the api log. The project and its
// volumes and the plugins folder are removed at the end, whether or not it passed.
import {
  composeOn,
  type ComposeResult,
  type ComposeStdio,
  envSettings,
  removedWithSmokeStack,
  waitSeconds,
} from './smoke-compose.ts';
import { expectEqual, step } from './smoke-http.ts';
import { SmokePluginsFolder } from './smoke-plugins.ts';

const project = 'paperstack-smoke-cli';
/** Its own web port, beside the smoke stack's. */
const webPort = process.env['CLI_WEB_PORT'] ?? '3998';
const webUrl = `http://127.0.0.1:${webPort}`;

/** The Owner `paperstack setup` makes: a long passphrase that isn't the email or organization name. */
const sara = {
  organization: 'Smoke Command Line',
  name: 'Sara Khan',
  email: 'sara@smoke.example',
  password: 'amber orchards whistle 7 copper kites',
};

/** What Auto-tag asks for when turned on (plugins/auto-tag/manifest.json). */
const autoTagScopes = 'documents:write,tags:write';

/** The door's socket file in the api image (`LOCAL_DOOR_SOCKET`, apps/api/Dockerfile). */
const socket = '/run/paperstack/api.sock';

/** A pick-several list added to Settings check, for `--set` of a list. */
const kinds = {
  key: 'kinds',
  type: 'multi_select',
  label: 'Kinds',
  default: ['letter'],
  options: [
    { value: 'invoice', label: 'Invoice' },
    { value: 'letter', label: 'Letter' },
    { value: 'receipt', label: 'Receipt' },
  ],
};

/** The secret given to Settings check with `--secret-stdin`: fresh each run, so no log held it before. */
const apiKey = `sk-smoke-cli-${String(Date.now())}`;

const notRunning =
  'error: the api isn’t running. Start it (docker compose up -d api) and run this with docker compose exec api paperstack …';

let folder: SmokePluginsFolder | undefined;
let up = false;

const piped: ComposeStdio = { stdout: 'pipe', stderr: 'pipe' };

/** Runs `docker compose` on this pass's project, with `stdio` (captured by default). */
function compose(args: string[], stdio: ComposeStdio = piped): Promise<ComposeResult> {
  const env = {
    WEB_PORT: webPort,
    SECRETS_KEY: envSettings['SECRETS_KEY'] ?? '',
    PLUGINS_FOLDER: folder?.path ?? '',
  };
  return composeOn(project, ['compose.yaml'], env, args, stdio);
}

/** `docker compose exec -T api paperstack <args>` (no terminal attached), given `input` on stdin. */
const paperstack = (args: string[], input?: string) =>
  compose(['exec', '-T', 'api', 'paperstack', ...args], { ...piped, input });

/** Only what a command printed and how it ended. */
const printed = ({ status, stdout, stderr }: ComposeResult) => ({ status, stdout, stderr });

/** A command's `--json` output, read after it exited 0 with nothing on its error output. */
function jsonOf(ran: ComposeResult): unknown {
  expectEqual(
    { status: ran.status, stderr: ran.stderr },
    { status: 0, stderr: '' },
    'exit and errors',
  );
  return JSON.parse(ran.stdout) as unknown;
}

/** `GET path` through this project's web port as `cookie`, as Settings → Plugins reads it. */
async function read(path: string, cookie: string): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${webUrl}${path}`, {
    headers: { cookie },
    signal: AbortSignal.timeout(5000),
  });
  return { status: response.status, body: await response.json() };
}

/** Auto-tag as Settings → Plugins reads it. */
async function autoTag(cookie: string): Promise<{ state?: unknown }> {
  const answer = await read('/api/v1/plugins/auto-tag', cookie);
  expectEqual(answer.status, 200, 'GET /api/v1/plugins/auto-tag status');
  return answer.body as { state?: unknown };
}

async function signIn(): Promise<string> {
  const response = await fetch(`${webUrl}/api/v1/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: sara.email, password: sara.password }),
    signal: AbortSignal.timeout(5000),
  });
  expectEqual(response.status, 200, 'POST /api/v1/session status');
  return response.headers.getSetCookie()[0]?.split(';')[0] ?? '';
}

/** Runs the command-line pass on its own Compose project, removing it at the end. */
export async function commandLinePass(): Promise<void> {
  console.log('\nCommand-line pass: a second, fresh install set up and run with paperstack alone');
  folder = await SmokePluginsFolder.empty();
  await folder.addExample('auto-tag', 'auto-tag');
  await folder.addSettingsCheck([kinds]);
  up = true;
  removedWithSmokeStack(removeCliStack);
  try {
    const started = await compose(
      ['up', '--no-build', '--wait', '--wait-timeout', String(waitSeconds)],
      { stdout: 'inherit', stderr: 'inherit' },
    );
    expectEqual(started.status, 0, `docker compose up of ${project} exit code`);
    await setUp();
    const cookie = await signIn();
    await pluginWalk(cookie);
    await settingsWalk(cookie);
    await wiringHolds();
  } catch (error) {
    await compose(['logs', '--no-color', '--timestamps'], { stdout: 'inherit', stderr: 'inherit' });
    throw error;
  } finally {
    await removeCliStack();
  }
}

/** `paperstack setup` makes Sara the Owner once; a second run is refused, changing nothing. */
async function setUp(): Promise<void> {
  const script = [
    'setup',
    '--organization',
    sara.organization,
    '--name',
    sara.name,
    '--email',
    sara.email,
    '--password-stdin',
  ];
  await step(
    'docker compose exec api paperstack setup --password-stdin makes Sara the Owner',
    async () => {
      const ran = await paperstack([...script, '--json'], `${sara.password}\n`);
      expectEqual(ran.status, 0, 'exit code');
      const answer = JSON.parse(ran.stdout) as {
        organization?: { name?: unknown };
        owner?: { name?: unknown; email?: unknown };
      };
      expectEqual(
        {
          organization: answer.organization?.name,
          owner: answer.owner?.name,
          email: answer.owner?.email,
        },
        { organization: sara.organization, owner: sara.name, email: sara.email },
        'setup answer',
      );
    },
    0,
  );
  await step('a second paperstack setup is refused: setup was already completed', async () => {
    expectEqual(
      printed(await paperstack(script, `${sara.password}\n`)),
      {
        status: 1,
        stdout: '',
        stderr:
          'error: Setup was already completed on this server. Invite more people from Settings → Team.\n',
      },
      'exit and output',
    );
  });
}

/**
 * list → install → enable → disable → remove of Auto-tag as Sara, each `--json` the api's answer;
 * then the audit log names Sara for each change, marked.
 */
async function pluginWalk(cookie: string): Promise<void> {
  const as = ['--as', sara.email];
  await step('paperstack plugin list --json prints what GET /api/v1/plugins answers', async () => {
    const listed = jsonOf(await paperstack(['plugin', 'list', '--json']));
    expectEqual(listed, (await read('/api/v1/plugins', cookie)).body, 'plugin list');
  });
  await step(
    'paperstack plugin install with a wrong name gives the api’s one error line',
    async () => {
      const { body } = await read('/api/v1/plugins/auto-tagg', cookie);
      expectEqual(
        printed(await paperstack(['plugin', 'install', 'auto-tagg', ...as, '--yes'])),
        {
          status: 1,
          stdout: '',
          stderr: `error: ${String((body as { detail?: unknown }).detail)}\n`,
        },
        'exit and output',
      );
    },
  );
  await step('paperstack plugin install without --as says to name who is acting', async () => {
    const ran = await paperstack(['plugin', 'install', 'auto-tag', '--yes']);
    expectEqual(
      { status: ran.status, stdout: ran.stdout, first: ran.stderr.split('\n')[0] },
      { status: 2, stdout: '', first: 'error: Say who you are with --as <email>.' },
      'exit and output',
    );
    expectEqual((await autoTag(cookie)).state, 'available', 'Auto-tag state');
  });
  await step(
    'paperstack plugin install auto-tag --json prints Auto-tag installed, as the api shows it',
    async () => {
      const installed = jsonOf(
        await paperstack(['plugin', 'install', 'auto-tag', ...as, '--yes', '--json']),
      );
      expectEqual(installed, await autoTag(cookie), 'Auto-tag');
      expectEqual((installed as { state?: unknown }).state, 'installed', 'state');
    },
    0,
  );
  await step(
    'paperstack plugin enable with no terminal and no --approve is refused, naming --approve',
    async () => {
      const ran = await paperstack(['plugin', 'enable', 'auto-tag', ...as]);
      expectEqual(
        { status: ran.status, stdout: ran.stdout, named: ran.stderr.includes('--approve=') },
        { status: 2, stdout: '', named: true },
        'exit and output',
      );
      expectEqual((await autoTag(cookie)).state, 'installed', 'Auto-tag state');
    },
  );
  await step(
    `paperstack plugin enable auto-tag --approve=${autoTagScopes} --json prints Auto-tag on`,
    async () => {
      const enabled = jsonOf(
        await paperstack([
          'plugin',
          'enable',
          'auto-tag',
          ...as,
          `--approve=${autoTagScopes}`,
          '--json',
        ]),
      );
      expectEqual(enabled, await autoTag(cookie), 'Auto-tag');
      expectEqual((enabled as { state?: unknown }).state, 'enabled', 'state');
    },
    0,
  );
  await step(
    'paperstack plugin disable auto-tag --json prints Auto-tag off, with no warning',
    async () => {
      const disabled = jsonOf(
        await paperstack(['plugin', 'disable', 'auto-tag', ...as, '--yes', '--json']),
      );
      expectEqual(disabled, { plugin: await autoTag(cookie), warning: null }, 'disable answer');
    },
    0,
  );
  await step(
    'paperstack plugin remove auto-tag --json prints Auto-tag available again',
    async () => {
      const removed = jsonOf(
        await paperstack([
          'plugin',
          'remove',
          'auto-tag',
          ...as,
          '--yes',
          '--delete-data=auto-tag',
          '--json',
        ]),
      );
      expectEqual(removed, await autoTag(cookie), 'Auto-tag');
      expectEqual((removed as { state?: unknown }).state, 'available', 'state');
    },
    0,
  );
  await step(
    'the audit log shows setup and each plugin change by Sara, via the command line',
    async () => {
      const { body } = await read('/api/v1/audit-entries?limit=100', cookie);
      const marked = (body as { items: AuditItem[] }).items
        .filter(({ fromCommandLine }) => fromCommandLine)
        .reverse()
        .map(({ activity, doer, ip }) => ({ activity, email: doer.email, ip }));
      expectEqual(
        marked,
        [
          'organization.set_up',
          'plugin.installed',
          'plugin.enabled',
          'plugin.disabled',
          'plugin.uninstalled',
        ].map((activity) => ({ activity, email: sara.email, ip: null })),
        'entries marked as from the command line',
      );
    },
  );
}

/** Settings check's settings as Settings → Plugins reads them. */
async function checkSettings(cookie: string): Promise<SettingsAnswer> {
  const answer = await read('/api/v1/plugins/settings-check/settings', cookie);
  expectEqual(answer.status, 200, 'GET /api/v1/plugins/settings-check/settings status');
  return answer.body as SettingsAnswer;
}

interface SettingsAnswer {
  settings: { key: string; value?: unknown; state?: unknown }[];
}

/** The value (or, for a secret, the state) of `key` in `answer`. */
const valueOf = (answer: SettingsAnswer, key: string) => {
  const setting = answer.settings.find((each) => each.key === key);
  return setting?.state ?? setting?.value;
};

/**
 * `plugin settings` on Settings check, as Sara: shown with its defaults, a list and a toggle set,
 * the toggle reset, a secret given on standard input; then the audit log shows each save marked.
 */
async function settingsWalk(cookie: string): Promise<void> {
  const as = ['--as', sara.email];
  const settings = ['plugin', 'settings', 'settings-check'];
  await step('paperstack plugin install settings-check installs Settings check', async () => {
    jsonOf(await paperstack(['plugin', 'install', 'settings-check', ...as, '--yes', '--json']));
  });
  await step('paperstack plugin settings settings-check shows its defaults', async () => {
    const ran = await paperstack(settings);
    expectEqual(ran.status, 0, 'exit code');
    const rows = ran.stdout.split('\n').map((line) => line.split(/ {3,}/));
    expectEqual(
      ['pages', 'language', 'kinds', 'apiKey'].map((key) => rows.find(([first]) => first === key)),
      [
        ['pages', 'Pages', '20 (default)'],
        ['language', 'Language', 'en (default)'],
        ['kinds', 'Kinds', 'letter (default)'],
        ['apiKey', 'API key', 'not set'],
      ],
      'rows',
    );
  });
  await step(
    'paperstack plugin settings --set kinds=receipt,invoice --set loud=on --json saves both, in option order',
    async () => {
      const saved = jsonOf(
        await paperstack([
          ...settings,
          '--set',
          'kinds=receipt,invoice',
          '--set',
          'loud=on',
          ...as,
          '--json',
        ]),
      );
      const shown = await checkSettings(cookie);
      expectEqual(saved, shown, 'saved settings');
      expectEqual(
        [valueOf(shown, 'kinds'), valueOf(shown, 'loud')],
        [['invoice', 'receipt'], true],
        'kinds and loud',
      );
    },
  );
  await step('paperstack plugin settings --reset loud brings back its default', async () => {
    const ran = await paperstack([...settings, '--reset', 'loud', ...as]);
    expectEqual(ran.status, 0, 'exit code');
    expectEqual(valueOf(await checkSettings(cookie), 'loud'), null, 'loud');
  });
  await step(
    'paperstack plugin settings --secret-stdin apiKey sets it, printing no secret',
    async () => {
      const ran = await paperstack([...settings, '--secret-stdin', 'apiKey', ...as], `${apiKey}\n`);
      expectEqual(
        { status: ran.status, stdout: ran.stdout },
        { status: 0, stdout: 'Saved 1 setting of settings-check: apiKey.\n' },
        'exit and output',
      );
      if (ran.stderr.includes(apiKey)) throw new Error('the command printed the secret');
      expectEqual(valueOf(await checkSettings(cookie), 'apiKey'), 'set', 'API key state');
    },
  );
  await step('the audit log shows the settings changes by Sara, via the command line', async () => {
    const { body } = await read('/api/v1/audit-entries?limit=100', cookie);
    const changes = (body as { items: AuditItem[] }).items
      .filter(({ activity }) => activity === 'plugin.settings_changed')
      .map(({ doer, fromCommandLine }) => ({ email: doer.email, fromCommandLine }));
    expectEqual(
      changes,
      [1, 2, 3].map(() => ({ email: sara.email, fromCommandLine: true })),
      'settings changes',
    );
    if (JSON.stringify(body).includes(apiKey)) throw new Error('the audit log holds the secret');
  });
}

interface AuditItem {
  activity: string;
  doer: { email: string | null };
  ip: string | null;
  fromCommandLine: boolean;
}

/**
 * Outside the api container nothing reaches the door: the worker and a `docker compose run --rm`
 * api say to start the api; the socket opens only for the app's user; no log holds the password.
 */
async function wiringHolds(): Promise<void> {
  const refusedIn = async (where: string[]) => {
    const ran = await compose([...where, 'paperstack', 'plugin', 'list']);
    expectEqual(
      { status: ran.status, stdout: ran.stdout, refused: ran.stderr.includes(notRunning) },
      { status: 1, stdout: '', refused: true },
      'exit and output',
    );
  };
  await step('docker compose exec worker paperstack plugin list is refused: start the api', () =>
    refusedIn(['exec', '-T', 'worker']),
  );
  await step('docker compose run --rm api paperstack plugin list is refused: start the api', () =>
    refusedIn(['run', '--rm', '--no-deps', '-T', 'api']),
  );
  await step('the api’s door socket file opens only for the app’s user (node)', async () => {
    const stat = await compose([
      'exec',
      '-T',
      'api',
      'stat',
      '-c',
      '%U %a',
      '/run/paperstack',
      socket,
    ]);
    expectEqual(
      { status: stat.status, owners: stat.stdout.trim().split('\n') },
      { status: 0, owners: ['node 700', 'node 600'] },
      'owner and mode',
    );
    const other = await compose([
      'exec',
      '-T',
      '--user',
      '65534',
      'api',
      'paperstack',
      'plugin',
      'list',
    ]);
    expectEqual(
      { failed: other.status !== 0, stdout: other.stdout },
      { failed: true, stdout: '' },
      'another user’s plugin list',
    );
  });
  for (const service of ['web', 'worker']) {
    await step(`the ${service} container has no door socket file`, async () => {
      const found = await compose(['exec', '-T', service, 'sh', '-c', `test -e ${socket}`]);
      expectEqual(found.status, 1, `test -e ${socket} exit code`);
    });
  }
  await step(
    'docker compose logs api holds neither the setup password nor the secret',
    async () => {
      const log = await compose(['logs', '--no-color', 'api']);
      expectEqual(log.status, 0, 'docker compose logs exit code');
      const secrets: [string, string][] = [
        ['the setup password', sara.password],
        ['the API key', apiKey],
      ];
      for (const [what, secret] of secrets) {
        if (log.stdout.includes(secret) || log.stderr.includes(secret)) {
          throw new Error(`the api log holds ${what}`);
        }
      }
    },
  );
}

/** Removes this pass's project (containers, network, volumes) and its plugins folder, once. */
async function removeCliStack(): Promise<void> {
  if (!up) return;
  up = false;
  console.log(`\nRemoving ${project} (containers, network, volumes)`);
  try {
    const down = await compose(['down', '--volumes', '--remove-orphans'], {
      stdout: 'inherit',
      stderr: 'inherit',
    });
    if (down.status !== 0) throw new Error(`docker compose down of ${project} failed`);
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await folder?.removeAll();
  }
}

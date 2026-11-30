import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditRecorder, type AuditBy, onCommandLine } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { emptyAuditLog, readEntriesWithEvents } from '../testing/audit.js';
import { runCommand } from '../testing/fake-terminal.js';
import {
  callPlugin,
  deletePlugin,
  type PluginStack,
  postPlugin,
  roomyPluginTimings,
  startPluginStack,
} from '../testing/plugin-stack.js';
import { testManifest, TestPluginsFolder } from '../testing/plugins-folder.js';

// The `paperstack plugin` commands and Settings → Plugins can never drift: they reach the same
// handlers, so walking one plugin through its whole life either way leaves the same audit entries,
// events and plugin list. Ann Lee (Owner of Acme Docs) walks both-ways (asking for two scopes,
// hearing one event, with a step for each hook) once through the web requests Settings → Plugins
// sends and once through the `paperstack` entry function; the audit log is emptied in between.
// The same goes for a change to both-settings' settings, made from the Settings page and the command.

const scopes = ['documents:read', 'tags:write'];

/** Every hook, each doing nothing, so each step goes through the worker. */
const hooks = `export default {
  onInstall: async () => {}, onEnable: async () => {}, onDisable: async () => {}, onUninstall: async () => {},
};`;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const time = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/** `value` with every id and time swapped for a stand-in, so two walks can be compared. */
function withoutIdsAndTimes(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutIdsAndTimes);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [key, withoutIdsAndTimes(inner)]),
    );
  }
  if (typeof value === 'string' && uuid.test(value)) return '<id>';
  if (typeof value === 'string' && time.test(value)) return '<time>';
  return value;
}

/**
 * What one walk left: each step's plugin as Settings → Plugins then gets it, the audit entries
 * (oldest first, each with the event it sent) and the plugin list at the end.
 */
interface Walk {
  steps: unknown[];
  entries: Record<string, unknown>[];
  list: unknown;
}

describe('the same result both ways', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  let ann: string;

  beforeAll(async () => {
    await folder.add('both-ways', {
      manifest: testManifest('both-ways', { scopes, events: ['document.created'] }),
      code: hooks,
    });
    await folder.add('both-settings', {
      manifest: testManifest('both-settings', {
        settings: [
          { key: 'signature', type: 'text', label: 'Signature', required: true },
          { key: 'pages', type: 'number', label: 'Pages', default: 10 },
          { key: 'notify', type: 'toggle', label: 'Notify' },
          {
            key: 'mode',
            type: 'select',
            label: 'Mode',
            default: 'fast',
            options: [
              { value: 'fast', label: 'Fast' },
              { value: 'careful', label: 'Careful' },
            ],
          },
        ],
      }),
    });
    stack = await startPluginStack({ folder, timings: roomyPluginTimings() });
    ann = stack.owner.email;
    expect((await postPlugin(stack.url, stack.cookie, 'both-settings/install')).status).toBe(200);
  });

  afterAll(async () => {
    await stack.stop();
  });

  const webPlugin = async () =>
    (await callPlugin(stack.url, stack.cookie, 'GET', 'both-ways')).body;

  /** Runs `steps` in turn, reading the plugin after each, then what they left in the log. */
  async function walk(steps: (() => Promise<unknown>)[]): Promise<Walk> {
    await emptyAuditLog(stack.databaseUrl);
    const after: unknown[] = [];
    for (const step of steps) {
      await step();
      after.push(await webPlugin());
    }
    const entries = (await readEntriesWithEvents(stack.url, stack.cookie)).reverse();
    const list = (await callPlugin(stack.url, stack.cookie, 'GET', '')).body;
    return {
      steps: after,
      entries: entries as unknown as Record<string, unknown>[],
      list,
    };
  }

  /** A web request Settings → Plugins sends, which must answer `status`. */
  const request = (status: number, send: () => Promise<{ status: number }>) => async () => {
    expect((await send()).status).toBe(status);
  };
  const post = (path: string, body?: unknown) => () =>
    postPlugin(stack.url, stack.cookie, `both-ways/${path}`, body);

  const web = () =>
    walk([
      request(200, post('install')),
      request(200, post('enable', { approvedScopes: scopes })),
      request(200, post('disable')),
      request(204, () => deletePlugin(stack.url, stack.cookie, 'both-ways', 'keep')),
    ]);

  const command =
    (...args: string[]) =>
    async () => {
      const ran = await runCommand(['plugin', ...args, '--as', ann, '--json'], stack.commandEnv);
      expect({ code: ran.code, err: ran.err }).toEqual({ code: 0, err: [] });
    };

  const commandLine = () =>
    walk([
      command('install', 'both-ways', '--yes'),
      command('enable', 'both-ways', `--approve=${scopes.join(',')}`),
      command('disable', 'both-ways', '--yes'),
      command('remove', 'both-ways', '--yes'),
    ]);

  /** The command-line mark: the flag, and no IP or browser (the database ties them together). */
  const mark = ['fromCommandLine', 'ip', 'userAgent', 'browser', 'os'] as const;

  const unmarked = (entries: Record<string, unknown>[]) =>
    entries.map((entry) =>
      Object.fromEntries(
        Object.entries(entry).filter(([key]) => !(mark as readonly string[]).includes(key)),
      ),
    );

  it('install, enable, disable and uninstall leave the same entries, events and list, the mark the only difference', async () => {
    const byWeb = await web();
    const byCommand = await commandLine();

    expect(byWeb.entries.map(({ activity }) => activity)).toEqual([
      'plugin.installed',
      'plugin.enabled',
      'plugin.disabled',
      'plugin.uninstalled',
    ]);
    expect(withoutIdsAndTimes(byCommand.steps)).toEqual(withoutIdsAndTimes(byWeb.steps));
    expect(withoutIdsAndTimes(byCommand.list)).toEqual(withoutIdsAndTimes(byWeb.list));
    expect(withoutIdsAndTimes(unmarked(byCommand.entries))).toEqual(
      withoutIdsAndTimes(unmarked(byWeb.entries)),
    );
    // Every command-line entry carries the mark; no web entry does.
    expect(byCommand.entries.map(({ fromCommandLine }) => fromCommandLine)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(byCommand.entries.every(({ ip, userAgent }) => ip === null && userAgent === null)).toBe(
      true,
    );
    // Each sent its event, kept with its data, so the events were compared too.
    expect(byWeb.entries.map(({ event }) => (event as { name?: string } | null)?.name)).toEqual([
      'plugin.installed',
      'plugin.enabled',
      'plugin.disabled',
      'plugin.uninstalled',
    ]);
    expect(byWeb.entries[1]?.event).toMatchObject({ kept: true, data: { approvedScopes: scopes } });
    expect(byWeb.entries.map(({ fromCommandLine }) => fromCommandLine)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it('a settings change leaves the same values and entries either way, the mark the only difference', async () => {
    const settingsWalk = async (steps: (() => Promise<unknown>)[]) => {
      await stack.sql('delete from plugin_settings');
      await emptyAuditLog(stack.databaseUrl);
      for (const step of steps) await step();
      const settings = (await callPlugin(stack.url, stack.cookie, 'GET', 'both-settings/settings'))
        .body;
      const entries = (await readEntriesWithEvents(stack.url, stack.cookie)).reverse();
      return { settings, entries: entries as unknown as Record<string, unknown>[] };
    };
    const save = (settings: Record<string, unknown>) =>
      request(200, () =>
        callPlugin(stack.url, stack.cookie, 'PATCH', 'both-settings/settings', { settings }),
      );
    const settings = (...flags: string[]) => command('settings', 'both-settings', ...flags);

    const byWeb = await settingsWalk([
      save({ signature: 'Best, Ann', pages: 25, notify: true, mode: 'careful' }),
      save({ pages: null }),
    ]);
    const byCommand = await settingsWalk([
      settings(
        '--set',
        'signature=Best, Ann',
        '--set',
        'pages=25',
        '--set',
        'notify=on',
        '--set',
        'mode=careful',
      ),
      settings('--reset', 'pages'),
    ]);

    expect(byWeb.entries.map(({ activity }) => activity)).toEqual([
      'plugin.settings_changed',
      'plugin.settings_changed',
    ]);
    expect(byCommand.settings).toEqual(byWeb.settings);
    expect(withoutIdsAndTimes(unmarked(byCommand.entries))).toEqual(
      withoutIdsAndTimes(unmarked(byWeb.entries)),
    );
    expect(byCommand.entries.map(({ fromCommandLine }) => fromCommandLine)).toEqual([true, true]);
    expect(byWeb.entries.map(({ fromCommandLine }) => fromCommandLine)).toEqual([false, false]);
  });

  // No change the door lets in starts other entries yet, so the rule for started entries is
  // checked on the recorder every door change goes through, as the door's context reaches it.
  it('marks every entry a command-line change started, and none a web change started', async () => {
    await emptyAuditLog(stack.databaseUrl);
    const { organizationId, userId, email } = stack.owner;
    const byAnn: AuditBy = {
      organizationId,
      doer: { kind: 'person', userId, name: 'Ann Lee', email },
      origin: { ip: '192.0.2.4', userAgent: 'Firefox' },
    };
    const cleanUp = (way: string) => ({
      activity: 'trash.cleaned_up' as const,
      subject: { kind: 'organization' as const, id: organizationId, name: 'Acme Docs' },
      started: [1, 2].map((n) => ({
        activity: 'document.deleted_for_good' as const,
        subject: { kind: 'document' as const, id: `${way}-${String(n)}`, name: `${way}.pdf` },
        event: {},
      })),
    });
    const recorder = new AuditRecorder(new Clock());
    const db = drizzle(stack.databaseUrl);
    await db.transaction(async (tx) => {
      await recorder.record(tx, onCommandLine(byAnn), cleanUp('typed'));
      await recorder.record(tx, byAnn, cleanUp('clicked'));
    });
    await db.$client.end();

    expect(
      await stack.sql(
        `select e.from_command_line as marked, count(*)::int as count
         from audit_entries e
         group by e.from_command_line order by marked`,
      ),
    ).toEqual([
      { marked: false, count: 3 },
      { marked: true, count: 3 },
    ]);
    expect(
      await stack.sql(
        `select s.from_command_line as starter, e.from_command_line as started
         from audit_entries e join audit_entries s on s.id = e.caused_by
         order by starter, started`,
      ),
    ).toEqual([
      { starter: false, started: false },
      { starter: false, started: false },
      { starter: true, started: true },
      { starter: true, started: true },
    ]);
  });
});

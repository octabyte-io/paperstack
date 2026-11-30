import { createServer } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DockerResult } from './docker.js';
import { runPaperstackCommand } from './paperstack.js';
import { recordingDocker } from './test-docker.js';
import { paperstackServer, type ServerState, setUpServer } from './test-paperstack-server.js';
import {
  changeProject,
  helloProject,
  helloUIProject,
  type ProjectFiles,
  removeProject,
  writeProject,
} from './test-projects.js';

const ends: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(ends.splice(0).map((end) => end()));
});

/** A port nothing listens on, on 127.0.0.1. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** The Docker commands a reload runs, as `composeCommands()` gives them. */
const restartWorker = ['restart worker', 'up --detach --wait --no-recreate worker'];
const restartApiAndWorker = ['restart api worker', 'up --detach --wait --no-recreate api worker'];

/** How a test's `paperstack dev` runs: the project, what the server holds, and Docker's own answers. */
interface DevRun {
  /** The project's files; {@link helloProject} by default. */
  files?: ProjectFiles;
  /** What the stand-in server holds, which a test may change while dev runs. */
  server?: ServerState;
  /** Docker's answer to a command, before the stand-in server's; undefined leaves it to the server. */
  answer?: (args: string[]) => Promise<Partial<DockerResult> | undefined> | undefined;
}

/**
 * Starts `paperstack dev` in a fresh project with a recording Docker and waits for its ready
 * block. Answers the project's folder, its web port, what it printed so far, the restarts run
 * since the start and the server commands sent since then; it is stopped (Ctrl+C) after the test.
 */
async function runningDev({
  files = helloProject(),
  server: state = setUpServer(),
  answer,
}: DevRun = {}) {
  const folder = await writeProject(files);
  const server = paperstackServer(state);
  const { docker, composeCommands } = recordingDocker(
    (args, input) => answer?.(args) ?? server.answer(args, input),
  );
  const ctrlC = new AbortController();
  const out: string[] = [];
  const err: string[] = [];
  const port = await freePort();
  const running = runPaperstackCommand(
    ['dev', '--port', String(port), '--mail-port', String(await freePort())],
    {},
    { out: (line) => out.push(line), err: (line) => err.push(line) },
    { folder, docker, stop: ctrlC.signal },
  );
  ends.push(async () => {
    ctrlC.abort();
    await running;
    await removeProject(folder);
  });
  await vi.waitFor(() => {
    expect(out).toContain('Press Ctrl+C to stop');
  }, waitLong);
  const started = composeCommands().length;
  const sentBefore = server.sent().length;
  return {
    folder,
    port,
    out,
    err,
    /** The Docker commands run since the ready block, but the server's own `paperstack` ones. */
    reloads: () =>
      composeCommands()
        .slice(started)
        .filter((command) => !command.startsWith('exec ')),
    /** The server's `paperstack` commands run since the ready block. */
    sent: () =>
      server
        .sent()
        .slice(sentBefore)
        .map(({ words }) => words),
  };
}

/** What a reload prints once its restart is done and the plugin is on. */
const readyAndOn: unknown[] = [expect.stringMatching(/^Ready in \d+\.\d s$/), 'Plugin hello: on'];

/** How long a test waits for a rebuild: a real type check and bundle on a busy machine. */
const waitLong = { timeout: 30_000 };

/** Long enough for a change to settle, build and restart when it would. */
const quiet = () => wait(1_500);

describe('paperstack dev reloading', () => {
  it('restarts only the worker when only server code changed, and says when it is ready', async () => {
    const { folder, out, reloads } = await runningDev();

    await changeProject(folder, { 'src/greeting.ts': "export const greeting = 'bonjour';\n" });

    await vi.waitFor(() => {
      expect(reloads()).toEqual(restartWorker);
      expect(out.slice(-3)).toEqual(['Restarting worker…', ...readyAndOn]);
    }, waitLong);
  });

  it('restarts the api and the worker when the manifest changed, and never web', async () => {
    const { folder, out, reloads } = await runningDev();

    await changeProject(folder, { 'manifest.json': '{"name":"hello","version":"1.2.4"}\n' });

    await vi.waitFor(() => {
      expect(reloads()).toEqual(restartApiAndWorker);
      expect(out.slice(-3)).toEqual(['Restarting api and worker…', ...readyAndOn]);
    }, waitLong);
    expect(reloads().join('\n')).not.toContain('web');
  });

  it('approves a scope added to the manifest after the restart, asking nothing', async () => {
    const server = setUpServer();
    const { folder, out, reloads, sent } = await runningDev({ server });

    server.plugins[0]?.scopes.push('documents:write');
    await changeProject(folder, {
      'manifest.json':
        '{"name":"hello","version":"1.2.3","scopes":["documents:read","documents:write"]}\n',
    });

    await vi.waitFor(() => {
      expect(out.slice(-1)).toEqual(['Plugin hello: on']);
    }, waitLong);
    expect(reloads()).toEqual(restartApiAndWorker);
    expect(sent()).toEqual([
      'plugin list --json',
      'plugin enable hello --as dev@example.com --approve=documents:read,documents:write --json',
    ]);
  });

  it('says which setting to fill in when a required one is added', async () => {
    const server = setUpServer();
    const { folder, port, out } = await runningDev({ server });

    const installed = server.plugins[0]?.installed;
    if (installed !== undefined) installed.missingSettings = [{ key: 'apiKey', label: 'API key' }];
    await changeProject(folder, { 'manifest.json': '{"name":"hello","version":"1.2.4"}\n' });

    await vi.waitFor(() => {
      expect(out.at(-1)).toBe('Plugin hello: Needs settings');
    }, waitLong);
    expect(out).toContain(`Fill in API key at http://127.0.0.1:${String(port)}/settings/plugins`);
  });

  it("shows every problem when the plugin doesn't fit, and on again once a save fixes it", async () => {
    const server = setUpServer();
    const { folder, out, reloads } = await runningDev({ server });
    const plugin = server.plugins[0];
    if (plugin === undefined) throw new Error('No hello plugin on the server.');

    plugin.fits = false;
    await changeProject(folder, { 'manifest.json': '{"name":"hello","version":"1.2.4"}\n' });
    await vi.waitFor(() => {
      expect(out.slice(-2)).toEqual([
        "Plugin hello: Doesn't fit",
        '  Needs another PaperStack version.',
      ]);
    }, waitLong);

    plugin.fits = true;
    await changeProject(folder, { 'manifest.json': '{"name":"hello","version":"1.2.5"}\n' });
    await vi.waitFor(() => {
      expect(reloads()).toEqual([...restartApiAndWorker, ...restartApiAndWorker]);
      expect(out.at(-1)).toBe('Plugin hello: on');
    }, waitLong);
  });

  it("shows every problem when the plugin can't be read", async () => {
    const server = setUpServer();
    const { folder, out } = await runningDev({ server });

    server.plugins = [];
    server.unreadable = [{ folder: 'hello', problems: ['"scopes" must be a list.', 'No "name".'] }];
    await changeProject(folder, { 'manifest.json': '{"name":"hello","scopes":"all"}\n' });

    await vi.waitFor(() => {
      expect(out.slice(-3)).toEqual([
        "Plugin hello: Can't be read",
        '  "scopes" must be a list.',
        '  No "name".',
      ]);
    }, waitLong);
  });

  it('warns that an edited migration is ignored, wipes nothing, and runs a new one', async () => {
    const { folder, out, reloads } = await runningDev({
      files: { ...helloProject(), 'migrations/0001_notes.sql': 'CREATE TABLE notes (id text);\n' },
    });

    await changeProject(folder, { 'migrations/0001_notes.sql': 'CREATE TABLE notes (id int);\n' });
    await vi.waitFor(() => {
      expect(out.at(-1)).toBe('Plugin hello: on');
    }, waitLong);
    expect(out).toContain(
      'migrations/0001_notes.sql changed after it ran: the change is ignored. ' +
        'Add a new migration file, or run paperstack dev --fresh to start over with empty data.',
    );

    const printed = out.length;
    await changeProject(folder, { 'migrations/0002_tags.sql': 'CREATE TABLE tags (id text);\n' });
    await vi.waitFor(() => {
      expect(reloads()).toEqual([...restartApiAndWorker, ...restartApiAndWorker]);
      expect(out.at(-1)).toBe('Plugin hello: on');
    }, waitLong);
    expect(out.slice(printed).join('\n')).not.toContain('ignored');
    expect(reloads().join('\n')).not.toMatch(/down|volume/);
  });

  it("says to start again and restarts nothing when the plugin's name changed", async () => {
    const { folder, out, reloads } = await runningDev();

    await changeProject(folder, { 'manifest.json': '{"name":"howdy","version":"1.2.3"}\n' });

    await vi.waitFor(() => {
      expect(out).toContain(
        "The plugin's name changed. Press Ctrl+C and run paperstack dev again.",
      );
    }, waitLong);
    await quiet();
    expect(reloads()).toEqual([]);
  });

  it('says to refresh the browser when the UI file changed', async () => {
    const { folder, out, reloads } = await runningDev({ files: helloUIProject() });

    await changeProject(folder, { 'src/mood.ts': "export const mood: string = 'other-mood';\n" });

    await vi.waitFor(() => {
      expect(out.at(-1)).toBe('UI changed: refresh your browser.');
    }, waitLong);
    expect(reloads()).toEqual(restartApiAndWorker);
    expect(out.slice(-2, -1)).toEqual(['Plugin hello: on']);
  });

  it('says to refresh the browser when the UI CSS changed', async () => {
    const { folder, out } = await runningDev({
      files: {
        ...helloProject(),
        'manifest.json': '{"name":"hello","version":"1.2.3","ui":{"css":"ui.css"}}\n',
        'ui.css': '.hello { color: red; }\n',
      },
    });

    await changeProject(folder, { 'ui.css': '.hello { color: blue; }\n' });

    await vi.waitFor(() => {
      expect(out.at(-1)).toBe('UI changed: refresh your browser.');
    }, waitLong);
  });

  it('restarts nothing when a rebuild gives the same folder', async () => {
    const { folder, reloads } = await runningDev();

    await changeProject(folder, { 'src/note.ts': 'export const unused = 1;\n' });
    await quiet();

    expect(reloads()).toEqual([]);
  });

  it('prints a failed build as it is and restarts nothing, then says when it is fixed', async () => {
    const { folder, out, err, reloads } = await runningDev();

    await changeProject(folder, { 'src/greeting.ts': "export const greeting: number = 'x';\n" });
    await vi.waitFor(() => {
      expect(err.join('\n')).toContain(
        "error TS2322: Type 'string' is not assignable to type 'number'.",
      );
    }, waitLong);
    await quiet();
    expect(reloads()).toEqual([]);

    await changeProject(folder, { 'src/greeting.ts': "export const greeting = 'fixed';\n" });

    await vi.waitFor(() => {
      expect(reloads()).toEqual(restartWorker);
    }, waitLong);
    expect(out).toContain('Fixed, reloading…');
  });

  it('restarts once for many saves in a row', async () => {
    const { folder, reloads } = await runningDev();

    for (const word of ['one', 'two', 'three', 'four']) {
      await changeProject(folder, { 'src/greeting.ts': `export const greeting = '${word}';\n` });
      await wait(50);
    }

    await vi.waitFor(() => {
      expect(reloads()).toEqual(restartWorker);
    }, waitLong);
    await quiet();
    expect(reloads()).toEqual(restartWorker);
  });

  it('restarts exactly once more for saves made during a restart', async () => {
    let restarted: () => void = () => undefined;
    let restarting: Promise<void> | undefined;
    const { folder, reloads } = await runningDev({
      answer: (args) => {
        if (!args.includes('restart')) return undefined;
        // The first restart lasts until the test lets it end.
        if (restarting !== undefined) return undefined;
        restarting = new Promise((resolve) => (restarted = resolve));
        return restarting.then(() => undefined);
      },
    });

    await changeProject(folder, { 'src/greeting.ts': "export const greeting = 'first';\n" });
    await vi.waitFor(() => {
      expect(reloads()).toEqual(['restart worker']);
    }, waitLong);
    for (const word of ['second', 'third', 'fourth']) {
      await changeProject(folder, { 'src/greeting.ts': `export const greeting = '${word}';\n` });
      await wait(400);
    }
    restarted();

    await vi.waitFor(() => {
      expect(reloads()).toEqual([...restartWorker, ...restartWorker]);
    }, waitLong);
    await quiet();
    expect(reloads()).toEqual([...restartWorker, ...restartWorker]);
  });

  it('restarts nothing when a test file changed', async () => {
    const { folder, out, err, reloads } = await runningDev();
    const printed = out.length;

    await changeProject(folder, { 'src/index.test.ts': 'export const wrong: number = 1;\n' });
    await quiet();

    expect(reloads()).toEqual([]);
    expect(out.slice(printed)).toEqual([]);
    expect(err).toEqual([]);
  });
});

import { readdir } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DockerResult, Follow } from './docker.js';
import { devPackageVersion } from './package-version.js';
import { runPaperstackCommand } from './paperstack.js';
import { recordingDocker } from './test-docker.js';
import { paperstackServer, type ServerState, setUpServer } from './test-paperstack-server.js';
import { helloProject, type ProjectFiles, removeProject, writeProject } from './test-projects.js';

// A PaperStack sending document.moved in version 1, replaced by version 2, and with `requires`
// deprecated: the SDK's manifest check reads a plugin project against it, as no real event
// version is replaced and nothing is deprecated yet.
vi.mock(import('@octabyte-io/paperstack-plugin-sdk/manifest'), async (importOriginal) => {
  const manifest = await importOriginal();
  const sent = { 'document.moved': { versions: [1, 2], bare: 1, replacedBy: { 1: 2 } } };
  const deprecated = {
    fields: { requires: { use: 'a check in the plugin’s own code', since: '1.3' } },
    extensionPoints: {},
  };
  return {
    ...manifest,
    checkManifest: (value: unknown) => manifest.checkManifest(value, sent, deprecated),
  };
});

const projects: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(projects.splice(0).map(removeProject));
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
  );
});

/** Holds a port on 127.0.0.1 open (taken, when `keep`) and answers its number. */
async function port(keep = false): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port: number } = server.address() as { port: number };
  if (keep) servers.push(server);
  else await new Promise((resolve) => server.close(resolve));
  return number;
}

interface DevRun {
  files?: ProjectFiles;
  /** What Docker answers to each command; by default every command works. */
  answer?: (args: string[], follow?: Follow) => Partial<DockerResult> | undefined;
  /** The printed line on which Ctrl+C is pressed; by default the ready block's last. */
  stopOn?: string;
  /** The ports to pass; by default two free ones. */
  ports?: { web: number; mail: number };
  flags?: string[];
  /** What the server in the api container holds; by default set up, with the plugin on. */
  server?: ServerState;
}

/**
 * Runs `paperstack dev` in a fresh project with a recording Docker, pressing Ctrl+C as soon as the
 * ready block asks for it, and answers the exit code, what it printed and the Docker commands run.
 */
async function dev({
  files = helloProject(),
  answer,
  ports,
  flags = [],
  server = setUpServer(),
  stopOn = 'Press Ctrl+C to stop',
}: DevRun = {}) {
  const folder = await writeProject(files);
  projects.push(folder);
  const { web, mail } = ports ?? { web: await port(), mail: await port() };
  const paperstack = paperstackServer(server);
  const { docker, composeCommands } = recordingDocker(
    (args, input, follow) => answer?.(args, follow) ?? paperstack.answer(args, input),
  );
  const ctrlC = new AbortController();
  const out: string[] = [];
  const err: string[] = [];
  const code = await runPaperstackCommand(
    ['dev', '--port', String(web), '--mail-port', String(mail), ...flags],
    {},
    {
      out: (line) => {
        out.push(line);
        if (line.includes(stopOn)) ctrlC.abort();
      },
      err: (line) => {
        err.push(line);
        if (line.includes(stopOn)) ctrlC.abort();
      },
    },
    { folder, docker, stop: ctrlC.signal },
  );
  return {
    folder,
    web,
    mail,
    code,
    out: out.join('\n'),
    err: err.join('\n'),
    /** The Compose commands run on the stack, leaving out the server commands sent into it. */
    commands: composeCommands().filter((command) => !command.startsWith('exec ')),
    /** Each `paperstack` command sent into the api container, as the words after `paperstack`. */
    sent: paperstack.sent().map(({ words }) => words),
    /** What each server command was given on standard input, when anything. */
    inputs: paperstack.sent().flatMap(({ input }) => (input === undefined ? [] : [input])),
  };
}

describe('paperstack dev', () => {
  it('starts PaperStack, prints the ready block, and on Ctrl+C stops it keeping the data', async () => {
    const { code, out, web, mail, commands } = await dev();

    expect(code).toBe(0);
    expect(out).toContain(`PaperStack ${devPackageVersion} is running`);
    expect(out).toContain(`http://127.0.0.1:${String(web)}`);
    expect(out).toContain(`http://127.0.0.1:${String(mail)}`);
    expect(out).toContain('Press Ctrl+C to stop');
    expect(commands).toEqual(['ps --quiet', 'up --detach --wait', 'down']);
  });

  it('prints each manifest warning as one line and still starts', async () => {
    const { code, out } = await dev({
      files: {
        ...helloProject(),
        'manifest.json': `${JSON.stringify({ name: 'hello', version: '1.2.3', displayName: 'Hello', paperstack: '>=0.1.0' })}\n`,
      },
    });

    expect(code).toBe(0);
    expect(out.split('\n')).toContain(
      'Warning: "paperstack" is >=0.1.0, which has no upper end, so the plugin would also load on PaperStack 1.0, where breaks are allowed: write ^0.1.0 instead',
    );
    expect(out).toContain('Press Ctrl+C to stop');
  });

  it('warns, still starting, when the plugin listens to a replaced event version', async () => {
    const { code, out } = await dev({
      files: {
        ...helloProject(),
        'manifest.json': `${JSON.stringify({ name: 'hello', version: '1.2.3', displayName: 'Hello', paperstack: '^1.0.0', scopes: ['documents:read'], events: ['document.moved@1'] })}\n`,
      },
    });

    expect(code).toBe(0);
    expect(out.split('\n')).toContain(
      'Warning: Hello listens to document.moved version 1, which is replaced by version 2. Listen to "document.moved@2" to get it.',
    );
    expect(out).toContain('Press Ctrl+C to stop');
  });

  it('warns, still starting, when the manifest uses a deprecated part', async () => {
    const { code, out } = await dev({
      files: {
        ...helloProject(),
        'manifest.json': `${JSON.stringify({ name: 'hello', version: '1.2.3', displayName: 'Hello', paperstack: '^1.0.0', scopes: ['documents:read'], events: [], requires: { 'auto-tag': '^1.0.0' } })}\n`,
      },
    });

    expect(code).toBe(0);
    expect(out.split('\n')).toContain(
      'Warning: Hello uses "requires", deprecated since PaperStack 1.3: use a check in the plugin’s own code instead. It works until PaperStack 2.0.',
    );
    expect(out).toContain('Press Ctrl+C to stop');
  });

  it('on a fresh stack sets up the Dev organization, installs the plugin and turns it on', async () => {
    const { code, sent, inputs } = await dev({
      server: { setUp: false, plugins: [{ name: 'hello', scopes: ['documents:read'] }] },
    });

    expect(code).toBe(0);
    expect(sent).toEqual([
      'plugin list --json',
      'setup --organization Dev organization --name Developer --email dev@example.com --password-stdin --json',
      'plugin list --json',
      'plugin install hello --as dev@example.com --yes --json',
      'plugin enable hello --as dev@example.com --approve=documents:read --json',
    ]);
    expect(inputs).toEqual(['paperstack-dev\n']);
  });

  it('on a second start with everything done sends only the status read, keeping the data', async () => {
    const { code, sent, commands } = await dev();

    expect(code).toBe(0);
    expect(sent).toEqual(['plugin list --json']);
    expect(commands).not.toContain('down --volumes');
  });

  it('only turns on a plugin that is installed but off', async () => {
    const { sent } = await dev({
      server: {
        setUp: true,
        plugins: [
          {
            name: 'hello',
            scopes: ['documents:read'],
            installed: { enabled: false, approvedScopes: [] },
          },
        ],
      },
    });

    expect(sent).toEqual([
      'plugin list --json',
      'plugin enable hello --as dev@example.com --approve=documents:read --json',
    ]);
  });

  it('approves the new scopes of a plugin that is on', async () => {
    const { sent, out } = await dev({
      server: {
        setUp: true,
        plugins: [
          {
            name: 'hello',
            scopes: ['documents:read', 'documents:write'],
            installed: { enabled: true, approvedScopes: ['documents:read'] },
          },
        ],
      },
    });

    expect(sent).toEqual([
      'plugin list --json',
      'plugin enable hello --as dev@example.com --approve=documents:read,documents:write --json',
    ]);
    expect(out).toContain('Plugin:  hello (on)');
  });

  it('asks to fill in an empty required setting and keeps running', async () => {
    const { code, out, sent, web } = await dev({
      server: {
        setUp: true,
        plugins: [
          {
            name: 'hello',
            scopes: [],
            installed: {
              enabled: false,
              approvedScopes: [],
              missingSettings: [{ key: 'apiKey', label: 'API key' }],
            },
          },
        ],
      },
    });

    expect(code).toBe(0);
    expect(out).toContain(`Fill in API key at http://127.0.0.1:${String(web)}/settings/plugins`);
    expect(out).toContain('Plugin:  hello (Needs settings)');
    expect(out).toContain('Press Ctrl+C to stop');
    expect(sent).toEqual(['plugin list --json']);
  });

  it('prints the ready block with the plugin, its status and the sign-in', async () => {
    const { out, web, mail } = await dev();

    expect(out.split('\n').slice(-7)).toEqual([
      `PaperStack ${devPackageVersion} is running`,
      '  Plugin:  hello (on)',
      `  Web:     http://127.0.0.1:${String(web)}`,
      '  Sign in: dev@example.com / paperstack-dev',
      `  Mail:    http://127.0.0.1:${String(mail)}`,
      'Press Ctrl+C to stop',
      'Stopping…',
    ]);
  });

  it('shows a plugin that doesn’t fit with its problems, without installing it', async () => {
    const { code, out, sent } = await dev({
      server: { setUp: true, plugins: [{ name: 'hello', scopes: [], fits: false }] },
    });

    expect(code).toBe(0);
    expect(out).toContain("Plugin:  hello (Doesn't fit)");
    expect(out).toContain('Needs another PaperStack version.');
    expect(sent).toEqual(['plugin list --json']);
  });

  it('prints why a set-up step was refused and stops the stack', async () => {
    const { code, err, commands } = await dev({
      answer: (args) =>
        args.includes('install')
          ? {
              exitCode: 1,
              stderr: JSON.stringify({
                code: 'plugin_worker_down',
                detail: 'The worker isn’t answering.',
              }),
            }
          : undefined,
      server: { setUp: true, plugins: [{ name: 'hello', scopes: [] }] },
    });

    expect(code).toBe(1);
    expect(err).toContain('The worker isn’t answering.');
    expect(commands).toEqual(['ps --quiet', 'up --detach --wait', 'down']);
  });

  it('builds the plugin before starting, for the stack to mount', async () => {
    const { folder } = await dev();

    expect(await readdir(join(folder, 'build'))).toEqual(['hello']);
  });

  it('with --fresh removes the containers and the data before starting', async () => {
    const { code, commands } = await dev({ flags: ['--fresh'] });

    expect(code).toBe(0);
    expect(commands).toEqual(['ps --quiet', 'down --volumes', 'up --detach --wait', 'down']);
  });

  it('replaces the containers a killed run left behind, keeping the data', async () => {
    const { code, commands } = await dev({
      answer: (args) => (args.includes('ps') ? { stdout: '3f2a9c1d\n' } : undefined),
    });

    expect(code).toBe(0);
    expect(commands).toEqual(['ps --quiet', 'down', 'up --detach --wait', 'down']);
  });

  it('says plainly when the images of this version aren’t published, and stops', async () => {
    const { code, err, commands } = await dev({
      answer: (args) =>
        args.includes('up')
          ? {
              exitCode: 1,
              stderr: 'Image ghcr.io/octabyte-io/paperstack-api Error error from registry: denied',
            }
          : undefined,
    });

    expect(code).toBe(1);
    expect(err).toContain(`PaperStack ${devPackageVersion} isn't published`);
    expect(err).toContain(`ghcr.io/octabyte-io/paperstack-api:${devPackageVersion}`);
    expect(commands).toEqual(['ps --quiet', 'up --detach --wait', 'down']);
  });

  it('prints what Docker said when the stack doesn’t start, and stops', async () => {
    const { code, err } = await dev({
      answer: (args) =>
        args.includes('up') ? { exitCode: 1, stderr: 'container api is unhealthy' } : undefined,
    });

    expect(code).toBe(1);
    expect(err).toContain('container api is unhealthy');
  });

  it('prints a failed first build and starts nothing', async () => {
    const files = helloProject();
    files['src/greeting.ts'] = "export const greeting: number = 'hello';\n";

    const { code, err, commands } = await dev({ files });

    expect(code).toBe(1);
    expect(err).toContain("error TS2322: Type 'string' is not assignable to type 'number'.");
    expect(commands).toEqual(['ps --quiet']);
  });

  it('stops at once when the web port is taken, naming --port', async () => {
    const { code, err, commands, folder } = await dev({
      ports: { web: await port(true), mail: await port() },
    });

    expect(code).toBe(1);
    expect(err).toMatch(/is taken.*--port/);
    expect(commands).toEqual(['ps --quiet']);
    await expect(readdir(join(folder, 'build'))).rejects.toThrow();
  });

  it('stops at once when the mail port is taken, naming --mail-port', async () => {
    const { code, err, commands } = await dev({
      ports: { web: await port(), mail: await port(true) },
    });

    expect(code).toBe(1);
    expect(err).toMatch(/is taken.*--mail-port/);
    expect(commands).toEqual(['ps --quiet']);
  });

  const sdkPackageJson = 'node_modules/@octabyte-io/paperstack-plugin-sdk/package.json';

  it('refuses a project without the SDK, giving the npm install line that fixes it', async () => {
    const files = Object.fromEntries(
      Object.entries(helloProject()).filter(([path]) => path !== sdkPackageJson),
    );

    const { code, err, commands } = await dev({ files });

    expect(code).toBe(1);
    expect(err).toContain(
      `npm install --save-dev --save-exact @octabyte-io/paperstack-plugin-sdk@${devPackageVersion}`,
    );
    expect(commands).toEqual([]);
  });

  it('refuses an SDK of another version, giving the npm install line that fixes it', async () => {
    const files = helloProject();
    files[sdkPackageJson] = JSON.stringify({
      name: '@octabyte-io/paperstack-plugin-sdk',
      version: '9.9.0',
    });

    const { code, err, commands } = await dev({ files });

    expect(code).toBe(1);
    expect(err).toContain(
      'npm install --save-dev --save-exact @octabyte-io/paperstack-plugin-dev@9.9.0',
    );
    expect(commands).toEqual([]);
  });

  it('refuses to run outside a plugin project', async () => {
    const { code, err, commands } = await dev({ files: { 'notes.txt': 'not a plugin\n' } });

    expect(code).toBe(1);
    expect(err).toContain('run this inside a plugin project');
    expect(commands).toEqual([]);
  });

  it('shows how to call it when a flag is wrong', async () => {
    const { code, err, commands } = await dev({ flags: ['--prot', '4000'] });

    expect(code).toBe(2);
    expect(err).toContain("Unknown option '--prot'");
    expect(err).toContain('paperstack dev [--port <n>]');
    expect(commands).toEqual([]);
  });
});

/** A line of the api's or the worker's log as `docker compose logs --no-color` gives it. */
const logged = (container: string, level: string, context: string, message: string) =>
  `${container}-1  | [Nest] 1  - 10/26/2026, 9:21:33 AM ${level.padStart(7)} [${context}] ${message} +2ms`;

/** What the api and the worker log while a document is uploaded, ending with a warning. */
const uploadLogs = [
  logged('api', 'LOG', 'RoutesResolver', 'UploadsController {/api/v1/uploads}'),
  logged('worker', 'LOG', 'plugin:hello', 'New document: Invoice'),
  logged('worker', 'LOG', 'plugin:auto-tag', 'Tagged Invoice'),
  logged('worker', 'WARN', 'Thumbnails', 'No preview for Invoice'),
];

/** Docker following the api's and the worker's logs, printing `lines` and then following on. */
const loggingDocker =
  (lines: string[]) =>
  (args: string[], follow?: Follow): Partial<DockerResult> | undefined => {
    if (!args.includes('logs')) return undefined;
    for (const line of lines) follow?.line(line);
    return undefined;
  };

describe('paperstack dev logs', () => {
  it("after the ready block shows the plugin's own lines and every warning, hiding routine ones", async () => {
    const { code, out, commands } = await dev({
      answer: loggingDocker(uploadLogs),
      stopOn: 'No preview for Invoice',
    });

    expect(code).toBe(0);
    expect(out.split('\n').slice(-4)).toEqual([
      'Press Ctrl+C to stop',
      '[hello] New document: Invoice',
      'worker warning: [Thumbnails] No preview for Invoice',
      'Stopping…',
    ]);
    expect(commands.find((command) => command.startsWith('logs '))).toMatch(
      /^logs --follow --no-color --since \d{4}-\d\d-\d\dT\S+Z api worker$/,
    );
  });

  it('with --verbose shows every line', async () => {
    const { out } = await dev({
      answer: loggingDocker(uploadLogs),
      flags: ['--verbose'],
      stopOn: 'No preview for Invoice',
    });

    expect(out.split('\n').slice(-6, -1)).toEqual(['Press Ctrl+C to stop', ...uploadLogs]);
  });

  it('follows the logs again when Docker stops following them, as a restart can make it', async () => {
    let followed = 0;
    const { out, commands } = await dev({
      answer: (args, follow) => {
        if (!args.includes('logs')) return undefined;
        followed += 1;
        follow?.line(logged('worker', 'LOG', 'plugin:hello', `Followed ${String(followed)}`));
        // The first follow ends by itself; the second follows on until Ctrl+C.
        return followed === 1 ? {} : undefined;
      },
      stopOn: 'Followed 2',
    });

    expect(out).toContain('[hello] Followed 1\n[hello] Followed 2');
    expect(commands.filter((command) => command.startsWith('logs '))).toHaveLength(2);
  });

  it('says why Docker could not follow the logs and keeps running', async () => {
    const { code, err, out } = await dev({
      answer: (args) =>
        args.includes('logs') ? { exitCode: 1, stderr: 'no such service: worker\n' } : undefined,
      stopOn: "Can't show the api's and the worker's logs",
    });

    expect(code).toBe(0);
    expect(err).toBe("Can't show the api's and the worker's logs: no such service: worker");
    expect(out).toContain('Stopping…');
  });
});

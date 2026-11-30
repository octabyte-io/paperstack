// The second half of `pnpm scaffold-check` (scripts/scaffold-check.ts, ADR 0095): the scaffolded
// `my-plugin` runs under `paperstack dev` (`npm run dev`) on the PaperStack images built on this
// computer, as an outside developer would run it. It waits for the ready block, signs in as the dev
// Owner through the api and sees the plugin on, uploads a document and sees the plugin's
// "New document <id> (<type>)" line, edits `src/events.ts` (only the worker restarts, and the new line
// shows) and `manifest.json` (the api and the worker restart), clicks "Say hello" in Chromium
// (apps/web/scaffold-check-tests) and sees the toast, presses Ctrl+C (no container left, the data
// kept for the next start) and runs again with `--fresh` (the data wiped). Every failure names its
// step. The dev project's containers and volumes are removed every time, pass or fail.
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';

import { literal } from './regexp-literal.ts';
import { type Restart, restartProblem } from './scaffold-check-dev-output.ts';
import {
  type DevCheckPlace,
  type DevRun,
  devProject,
  pressCtrlC,
  startDev,
  useDevPlace,
} from './scaffold-check-dev-run.ts';
import { rootDir, runChecked } from './smoke-compose.ts';

/** The Dev organization's Owner, as `paperstack dev` makes them (copied, as the restart lines are). */
const devSignIn = { email: 'dev@example.com', password: 'paperstack-dev' };

/** How long the first start may take: migrations, every container's health. */
const startMs = 10 * 60_000;
/** How long a reload, a plugin line or a stop may take. */
const stepMs = 3 * 60_000;

/** Runs `check`, failing with `name` put before what went wrong. */
async function step<T>(name: string, check: () => Promise<T> | T): Promise<T> {
  try {
    return await check();
  } catch (error) {
    throw new Error(`${name} failed: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
}

/** A port nothing on 127.0.0.1 listens on now. */
async function freePort(): Promise<number> {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  server.close();
  await once(server, 'close');
  if (address === null || typeof address === 'string') throw new Error('no free port found');
  return address.port;
}

/** The web address of the dev stack and the Dev Owner's session there. */
interface Stack {
  web: string;
  cookie: string;
}

/** Signs the Dev organization's Owner in through the api, as a script would. */
async function signIn(web: string): Promise<Stack> {
  const answer = await fetch(`${web}/api/v1/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(devSignIn),
    signal: AbortSignal.timeout(10_000),
  });
  if (answer.status !== 200) {
    throw new Error(
      `signing ${devSignIn.email} in answered ${String(answer.status)}: ${await answer.text()}`,
    );
  }
  const cookie = answer.headers.getSetCookie()[0]?.split(';')[0];
  if (cookie === undefined) throw new Error('signing in gave no session cookie');
  return { web, cookie };
}

/** GETs `path` under /api/v1 as the Dev Owner and answers its JSON. */
async function read<T>(stack: Stack, path: string): Promise<T> {
  const answer = await fetch(`${stack.web}/api/v1${path}`, {
    headers: { cookie: stack.cookie },
    signal: AbortSignal.timeout(10_000),
  });
  if (!answer.ok) throw new Error(`GET /api/v1${path} answered ${String(answer.status)}`);
  return (await answer.json()) as T;
}

/** Fails unless the api lists `pluginName` on (installed and enabled) for the Dev organization. */
async function expectPluginOn(stack: Stack, pluginName: string): Promise<void> {
  const { plugins } = await read<{ plugins: { name: string; state: string }[] }>(stack, '/plugins');
  const state = plugins.find(({ name }) => name === pluginName)?.state;
  if (state !== 'enabled') {
    throw new Error(`the api lists ${pluginName} as ${state ?? 'missing'}, not enabled`);
  }
}

/**
 * Uploads a small text file named `<title>.txt` as the Dev Owner (its title is `title`), and
 * answers its document's id.
 */
async function upload(stack: Stack, title: string): Promise<string> {
  const form = new FormData();
  form.append('file', new Blob([`${title}\n`], { type: 'text/plain' }), `${title}.txt`);
  const answer = await fetch(`${stack.web}/api/v1/documents`, {
    method: 'POST',
    headers: { cookie: stack.cookie },
    body: form,
    signal: AbortSignal.timeout(60_000),
  });
  if (answer.status !== 201) {
    throw new Error(
      `uploading ${title}.txt answered ${String(answer.status)}: ${await answer.text()}`,
    );
  }
  return ((await answer.json()) as { id: string }).id;
}

/** The titles of the Dev organization's documents (the first page, newest first). */
async function documentTitles(stack: Stack): Promise<string[]> {
  const { items } = await read<{ items: { title: string }[] }>(stack, '/documents');
  return items.map(({ title }) => title);
}

/** Replaces `from` with `to` in the project's file `path`, as a developer saving it would. */
async function edit(place: DevCheckPlace, path: string, from: string, to: string): Promise<void> {
  const file = join(place.project, path);
  const text = await readFile(file, 'utf8');
  if (!text.includes(from)) throw new Error(`${path} holds no ${JSON.stringify(from)} to change`);
  await writeFile(file, text.replace(from, to));
}

/**
 * Saves a change with `save` and checks `paperstack dev` restarted `expected` only, came back
 * ("Ready in") and still has the plugin on.
 */
async function reload(
  run: DevRun,
  place: DevCheckPlace,
  expected: Restart,
  save: () => Promise<void>,
) {
  const from = run.output.mark();
  await save();
  const ready = await run.output.waitFor(/^Ready in /, { what: 'the reload', ms: stepMs, from });
  const problem = restartProblem(run.output.lines.slice(from, ready), expected);
  if (problem !== undefined) throw new Error(problem);
  await run.output.waitFor(`Plugin ${place.pluginName}: on`, {
    what: 'the plugin after the reload',
    ms: stepMs,
    from: ready,
  });
}

/** Starts `npm run dev` with `flags`, waits for the ready block with the plugin on and signs in. */
async function startToReady(place: DevCheckPlace, flags: string[], web: string) {
  const run = startDev(place, flags);
  const ready = await run.output.waitFor('Press Ctrl+C to stop', {
    what: 'the ready block',
    ms: startMs,
  });
  const plugin = run.output.lines.slice(0, ready).find((line) => line.startsWith('  Plugin:  '));
  if (plugin !== `  Plugin:  ${place.pluginName} (on)`) {
    throw new Error(`the ready block says ${JSON.stringify(plugin ?? 'nothing of the plugin')}`);
  }
  const stack = await signIn(web);
  await expectPluginOn(stack, place.pluginName);
  return { run, stack };
}

/** Clicks "Say hello" on the document `title` in Chromium and sees the plugin's toast. */
async function clickSayHello(place: DevCheckPlace, web: string, title: string): Promise<void> {
  await runChecked(
    'pnpm',
    [
      '--filter',
      '@paperstack/web',
      'exec',
      'playwright',
      'test',
      '--config',
      'playwright.scaffold-check.config.ts',
    ],
    {
      cwd: rootDir,
      env: {
        ...process.env,
        SCAFFOLD_CHECK_URL: web,
        SCAFFOLD_CHECK_EMAIL: devSignIn.email,
        SCAFFOLD_CHECK_PASSWORD: devSignIn.password,
        SCAFFOLD_CHECK_TITLE: title,
        SCAFFOLD_CHECK_TOAST: `Hello from ${place.pluginName}`,
      },
    },
  );
}

/** Fails unless Docker already has `image`, so the check runs this computer's images, never pulled ones. */
function expectLocalImage(image: string): void {
  const inspected = spawnSync('docker', ['image', 'inspect', image], { stdio: 'ignore' });
  if (inspected.status !== 0) {
    throw new Error(
      `Docker has no ${image}. Build the api and web images of this version first (as the release workflow does).`,
    );
  }
}

/** Runs the scaffolded project under `paperstack dev` through every step (see the top of this file). */
export async function checkDev(place: DevCheckPlace): Promise<void> {
  const { say, pluginName } = place;
  const project = devProject(pluginName);
  await step('Checking the images and the dev project', () => {
    for (const app of ['api', 'web']) {
      expectLocalImage(`ghcr.io/octabyte-io/paperstack-${app}:${place.version}`);
    }
    if (project.containers().length > 0 || project.volumes().length > 0) {
      throw new Error(
        `Docker already holds the dev project ${project.name} (a ${pluginName} of your own?). ` +
          `Remove it first: docker compose --project-name ${project.name} down --volumes`,
      );
    }
  });
  useDevPlace(place);
  const port = await freePort();
  const mailPort = await freePort();
  const ports = ['--port', String(port), '--mail-port', String(mailPort)];
  const web = `http://127.0.0.1:${String(port)}`;
  const titles = { first: 'Scaffold check invoice', second: 'Scaffold check receipt' };

  const { run, stack } = await step('npm run dev', () => startToReady(place, ports, web));
  say(`npm run dev printed the ready block, and the api lists ${pluginName} on`);

  await step('The plugin’s line for a new document', async () => {
    const from = run.output.mark();
    const id = await upload(stack, titles.first);
    // A line starting so: the file type after the `(` depends on the upload, and a text pattern must match the whole line.
    await run.output.waitFor(new RegExp(`^${literal(`[${pluginName}] New document ${id} (`)}`), {
      what: 'the plugin’s line',
      ms: stepMs,
      from,
    });
  });
  say(`an upload printed "[${pluginName}] New document <its id> (…)"`);

  await step('Editing src/events.ts', async () => {
    await reload(run, place, 'worker', () =>
      edit(place, 'src/events.ts', 'New document ', 'Document added '),
    );
    const from = run.output.mark();
    const id = await upload(stack, titles.second);
    await run.output.waitFor(new RegExp(`^${literal(`[${pluginName}] Document added ${id} (`)}`), {
      what: 'the edited line',
      ms: stepMs,
      from,
    });
  });
  say('editing src/events.ts restarted only the worker, and the new line shows');

  await step('Editing manifest.json', () =>
    reload(run, place, 'api-and-worker', () =>
      edit(place, 'manifest.json', '"displayName": "', '"displayName": "Edited '),
    ),
  );
  say('editing manifest.json restarted the api and the worker, and the plugin is still on');

  await step('Clicking Say hello in Chromium', () => clickSayHello(place, web, titles.first));
  say(`clicking "Say hello" showed "Hello from ${pluginName}"`);

  await step('Ctrl+C', async () => {
    await pressCtrlC(run, stepMs);
    const left = project.containers();
    if (left.length > 0) throw new Error(`${String(left.length)} containers are left`);
    if (project.volumes().length === 0) throw new Error('the data volumes are gone');
  });
  say('Ctrl+C stopped every container and kept the data');

  await step('npm run dev again', async () => {
    const again = await startToReady(place, ports, web);
    const kept = await documentTitles(again.stack);
    if (!kept.includes(titles.first)) {
      throw new Error(`the documents are ${JSON.stringify(kept)}, without ${titles.first}`);
    }
    await pressCtrlC(again.run, stepMs);
  });
  say(`the next start still has "${titles.first}"`);

  await step('npm run dev --fresh', async () => {
    const fresh = await startToReady(place, [...ports, '--fresh'], web);
    const left = await documentTitles(fresh.stack);
    if (left.length > 0) throw new Error(`the documents ${JSON.stringify(left)} are still there`);
    await pressCtrlC(fresh.run, stepMs);
  });
  say('npm run dev --fresh started with no documents');
}

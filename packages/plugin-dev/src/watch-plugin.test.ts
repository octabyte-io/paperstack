import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { buildPlugin } from './build-plugin.js';
import {
  changeProject,
  helloProject,
  helloUIProject,
  type ProjectFiles,
  removeProject,
  writeProject,
} from './test-projects.js';
import { watchPlugin } from './watch-plugin.js';

const projects: string[] = [];
const stops: AbortController[] = [];

afterEach(async () => {
  for (const stop of stops.splice(0)) stop.abort();
  await Promise.all(projects.splice(0).map(removeProject));
});

/** A built project being watched, and the lines the watcher printed. */
async function watchedProject(files: ProjectFiles = helloProject()) {
  const folder = await writeProject(files);
  projects.push(folder);
  await buildPlugin(folder);
  const out: string[] = [];
  const err: string[] = [];
  const stop = new AbortController();
  stops.push(stop);
  watchPlugin(
    folder,
    { out: (line) => out.push(line), err: (line) => err.push(line) },
    stop.signal,
  );
  return { folder, out, err };
}

/** How long a test waits for a rebuild: a real type check and bundle on a busy machine. */
const waitLong = { timeout: 30_000 };

const bundleOf = (folder: string) => readFile(join(folder, 'build/hello/dist/index.js'), 'utf8');

it('rebuilds once when a change settles and says how long it took', async () => {
  const { folder, out } = await watchedProject();

  await changeProject(folder, { 'src/greeting.ts': "export const greeting = 'bonjour';\n" });
  await changeProject(folder, { 'manifest.json': '{"name":"hello","version":"1.2.4"}\n' });

  await vi.waitFor(() => {
    expect(out).toHaveLength(1);
  }, waitLong);
  expect(out[0]).toMatch(/^Rebuilt in \d+\.\d s$/);
  expect(await bundleOf(folder)).toContain('bonjour');
  await wait(1_000);
  expect(out).toHaveLength(1);
});

it('prints each manifest warning as one line after a rebuild', async () => {
  const { folder, out } = await watchedProject();

  await changeProject(folder, {
    'manifest.json': '{"name":"hello","version":"1.2.4","paperstack":">=1.2.0"}\n',
  });

  await vi.waitFor(() => {
    expect(out).toHaveLength(2);
  }, waitLong);
  expect(out[0]).toMatch(/^Rebuilt in \d+\.\d s$/);
  expect(out[1]).toBe(
    'Warning: "paperstack" is >=1.2.0, which has no upper end, so the plugin would also load on PaperStack 2.0, where breaks are allowed: write ^1.2.0 instead',
  );
});

it('rebuilds when a migration is added', async () => {
  const { folder, out } = await watchedProject();

  await changeProject(folder, { 'migrations/0001_notes.sql': 'CREATE TABLE notes (id text);\n' });

  await vi.waitFor(async () => {
    expect(out).toHaveLength(1);
    await readFile(join(folder, 'build/hello/migrations/0001_notes.sql'));
  }, waitLong);
});

it('prints the error output when a rebuild fails, then rebuilds once it is fixed', async () => {
  const { folder, out, err } = await watchedProject();

  await changeProject(folder, { 'src/greeting.ts': "export const greeting: number = 'x';\n" });
  await vi.waitFor(() => {
    expect(err.join('\n')).toContain('error TS2322');
  }, waitLong);
  await changeProject(folder, { 'src/greeting.ts': "export const greeting = 'fixed';\n" });

  await vi.waitFor(() => {
    expect(out).toHaveLength(1);
  }, waitLong);
  expect(await bundleOf(folder)).toContain('fixed');
});

it('ignores test files', async () => {
  const { folder, out, err } = await watchedProject();

  await changeProject(folder, { 'src/index.test.ts': 'export const wrong: number = 1;\n' });
  await wait(1_000);

  expect(out).toEqual([]);
  expect(err).toEqual([]);
});

it('rebuilds when the UI file or its CSS file changes', async () => {
  const { folder, out } = await watchedProject({
    ...helloUIProject(),
    'manifest.json':
      '{"name":"hello","version":"1.2.3","ui":{"file":"dist/ui.js","css":"ui.css"}}\n',
    'ui.css': '.hello { color: red; }\n',
  });

  await changeProject(folder, { 'src/mood.ts': "export const mood = 'ui-sunny';\n" });
  await vi.waitFor(async () => {
    expect(out).toHaveLength(1);
    expect(await readFile(join(folder, 'build/hello/dist/ui.js'), 'utf8')).toContain('ui-sunny');
  }, waitLong);
  await changeProject(folder, { 'ui.css': '.hello { color: blue; }\n' });

  await vi.waitFor(async () => {
    expect(out).toHaveLength(2);
    expect(await readFile(join(folder, 'build/hello/ui.css'), 'utf8')).toContain('blue');
  }, waitLong);
});

import { afterEach, describe, expect, it } from 'vitest';
import { readLoadedFolder, reloadDecision } from './restart-needed.js';
import { type ProjectFiles, removeProject, writeProject } from './test-projects.js';

const folders: string[] = [];

afterEach(async () => {
  await Promise.all(folders.splice(0).map(removeProject));
});

/** A built plugin folder as `paperstack build` writes it, with a UI file and its CSS. */
const built: ProjectFiles = {
  'package.json':
    '{"name":"hello-plugin","version":"1.2.3","type":"module","main":"dist/index.js"}\n',
  'manifest.json': '{"name":"hello","version":"1.2.3","ui":{"file":"dist/ui.js","css":"ui.css"}}\n',
  'dist/index.js': "export default { greeting: 'hello' };\n",
  'dist/ui.js': "export default 'section';\n",
  'ui.css': '.hello { color: red; }\n',
  'migrations/0001_notes.sql': 'CREATE TABLE notes (id text);\n',
};

/** The decision for going from the folder `built` to `built` with `changes` (undefined removes a file). */
async function decisionFor(changes: Record<string, string | undefined>) {
  const last = await writeProject(built);
  const next = await writeProject(
    Object.fromEntries(
      Object.entries({ ...built, ...changes }).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
    ),
  );
  folders.push(last, next);
  return reloadDecision(await readLoadedFolder(last), await readLoadedFolder(next));
}

/** The restart for going from the folder `built` to `built` with `changes`. */
async function restartFor(changes: Record<string, string | undefined>) {
  return (await decisionFor(changes)).restart;
}

describe('the restart a rebuild needs', () => {
  it('is none when nothing changed', async () => {
    expect(await restartFor({})).toBe('none');
  });

  it('is the worker only when only the server code changed', async () => {
    expect(await restartFor({ 'dist/index.js': "export default { greeting: 'bonjour' };\n" })).toBe(
      'worker',
    );
  });

  it.each([
    [
      'the manifest changes',
      { 'manifest.json': '{"name":"hello","version":"1.2.3","scopes":[]}\n' },
    ],
    [
      'the version changes',
      {
        'package.json':
          '{"name":"hello-plugin","version":"1.2.4","type":"module","main":"dist/index.js"}\n',
      },
    ],
    ['a migration is added', { 'migrations/0002_tags.sql': 'CREATE TABLE tags (id text);\n' }],
    ['a migration is edited', { 'migrations/0001_notes.sql': 'CREATE TABLE notes (id int);\n' }],
    ['the UI file changes', { 'dist/ui.js': "export default 'other section';\n" }],
    ['the UI CSS changes', { 'ui.css': '.hello { color: blue; }\n' }],
    ['a file is removed', { 'ui.css': undefined }],
    [
      'the server code changes along with something else',
      { 'dist/index.js': 'export default {};\n', 'ui.css': '.hello { color: blue; }\n' },
    ],
  ])('is the api and the worker when %s', async (_change, changes) => {
    expect(await restartFor(changes)).toBe('api-and-worker');
  });
});

describe('what a rebuild says', () => {
  it('says nothing when nothing but code changed', async () => {
    expect(
      await decisionFor({ 'dist/index.js': "export default { greeting: 'bonjour' };\n" }),
    ).toEqual({ restart: 'worker', warnings: [], uiChanged: false });
  });

  it('warns that an edited migration that already ran is ignored, and still restarts', async () => {
    expect(
      await decisionFor({ 'migrations/0001_notes.sql': 'CREATE TABLE notes (id int);\n' }),
    ).toEqual({
      restart: 'api-and-worker',
      warnings: [
        'migrations/0001_notes.sql changed after it ran: the change is ignored. ' +
          'Add a new migration file, or run paperstack dev --fresh to start over with empty data.',
      ],
      uiChanged: false,
    });
  });

  it('gives no warning for a new migration file', async () => {
    expect(
      await decisionFor({ 'migrations/0002_tags.sql': 'CREATE TABLE tags (id text);\n' }),
    ).toEqual({ restart: 'api-and-worker', warnings: [], uiChanged: false });
  });

  it('restarts nothing and says to start again when the plugin was renamed', async () => {
    expect(
      await decisionFor({
        'manifest.json': '{"name":"howdy","version":"1.2.3"}\n',
        'dist/index.js': 'export default {};\n',
      }),
    ).toEqual({
      restart: 'none',
      warnings: ["The plugin's name changed. Press Ctrl+C and run paperstack dev again."],
      uiChanged: false,
    });
  });

  it.each([
    ['the UI file', { 'dist/ui.js': "export default 'other section';\n" }],
    ['the UI CSS', { 'ui.css': '.hello { color: blue; }\n' }],
  ])('says the UI changed when %s changed', async (_file, changes) => {
    expect(await decisionFor(changes)).toEqual({
      restart: 'api-and-worker',
      warnings: [],
      uiChanged: true,
    });
  });

  it('says the UI changed when the manifest names another CSS file', async () => {
    expect(
      await decisionFor({
        'manifest.json':
          '{"name":"hello","version":"1.2.3","ui":{"file":"dist/ui.js","css":"other.css"}}\n',
        'other.css': '.hello { color: red; }\n',
      }),
    ).toMatchObject({ uiChanged: true });
  });
});

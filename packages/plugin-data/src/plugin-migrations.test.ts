import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { pluginMigrationsOf } from './plugin-migrations.js';

// A plugin's migrations are the SQL files `drizzle-kit generate` makes, listed by Drizzle's journal
// (ADR 0066), read from the plugin's folder as an install reads them.

const folders: string[] = [];

afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true })));
});

/** A plugin folder holding `files` (path to text). */
async function pluginFolder(files: Record<string, string>): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'plugin-data-'));
  folders.push(folder);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(folder, path, '..'), { recursive: true });
    await writeFile(join(folder, path), text);
  }
  return folder;
}

const journal = (...entries: { tag: string; when: number }[]) =>
  JSON.stringify({ version: '7', dialect: 'postgresql', entries });

describe('reading a plugin’s migrations', () => {
  it('reads none from a plugin without a migrations folder', async () => {
    const folder = await pluginFolder({ 'manifest.json': '{}' });

    await expect(pluginMigrationsOf(folder)).resolves.toEqual({ migrations: [] });
  });

  it('reads each file the journal lists, oldest first, cut at its statement breakpoints', async () => {
    const first = 'CREATE TABLE a (id int);\n--> statement-breakpoint\nCREATE TABLE b (id int);';
    const folder = await pluginFolder({
      'migrations/meta/_journal.json': journal(
        { tag: '0000_first', when: 1000 },
        { tag: '0001_second', when: 2000 },
      ),
      'migrations/0000_first.sql': first,
      'migrations/0001_second.sql': 'DROP TABLE b;',
    });

    await expect(pluginMigrationsOf(folder)).resolves.toEqual({
      migrations: [
        {
          tag: '0000_first',
          when: 1000,
          statements: ['CREATE TABLE a (id int);\n', '\nCREATE TABLE b (id int);'],
          hash: 'd71b543baa7e2d232deffcf9d3d706b89a7a3adc0091c9962c8c0c01f8b79c1d',
        },
        {
          tag: '0001_second',
          when: 2000,
          statements: ['DROP TABLE b;'],
          hash: '9d57da54d87384004f642a2f891d60061f31779723107ed252c2def501e33c1c',
        },
      ],
    });
  });

  it.each([
    ['no journal', {}, 'migrations/meta/_journal.json is missing or not valid JSON'],
    [
      'a journal that isn’t JSON',
      { 'migrations/meta/_journal.json': '{' },
      'migrations/meta/_journal.json is missing or not valid JSON',
    ],
    [
      'a journal that isn’t Drizzle’s',
      { 'migrations/meta/_journal.json': '{"entries":[{"tag":"../x","when":1}]}' },
      'migrations/meta/_journal.json isn’t a Drizzle journal',
    ],
    [
      'a listed file that is missing',
      { 'migrations/meta/_journal.json': journal({ tag: '0000_first', when: 1 }) },
      'migrations/0000_first.sql is missing',
    ],
    [
      'files out of time order',
      {
        'migrations/meta/_journal.json': journal(
          { tag: '0000_first', when: 2 },
          { tag: '0001_second', when: 2 },
        ),
        'migrations/0000_first.sql': 'SELECT 1;',
        'migrations/0001_second.sql': 'SELECT 2;',
      },
      'migrations/meta/_journal.json lists 0001_second out of time order',
    ],
  ])('names the problem with %s', async (_, files, problem) => {
    const folder = await pluginFolder({ 'migrations/.keep': '', ...files });

    await expect(pluginMigrationsOf(folder)).resolves.toEqual({ problem });
  });
});

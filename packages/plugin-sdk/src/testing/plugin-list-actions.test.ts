import type { PaperStack, PaperStackError } from '@octabyte-io/paperstack-api-client';
import { describe, expect, it } from 'vitest';

import { definePlugin, type JobRunFacts } from '../index.js';
import { createTestEnvironment, type TestEnvironment } from './index.js';

// Plugin list actions in the test environment: starting one on a selection as a person, the real
// api's checks before it (in the api's order), and the run `settle()` works, its job items the
// selected ids.

const manifest = {
  name: 'retagger',
  version: '1.0.0',
  displayName: 'Retagger',
  paperstack: '^1.0.0',
  scopes: ['documents:read'],
  events: [],
  settings: [{ key: 'apiKey', label: 'API key', type: 'secret' }],
  jobs: [{ key: 'retag', label: 'Retag' }],
  ui: {
    listActions: [
      { key: 'retag-many', label: 'Re-tag', icon: 'tag', job: 'retag' },
      { key: 'peek', label: 'Peek', icon: 'eye', job: 'retag', needs: 'documents.view' },
    ],
  },
};

const seen: { run: JobRunFacts; input: unknown; item: string }[] = [];
const plugin = definePlugin({
  jobs: {
    retag: {
      items: () => Promise.reject(new Error('A list action’s run never lists')),
      run: (item, input, ctx) => {
        seen.push({ run: ctx.run, input, item });
        return Promise.resolve();
      },
    },
  },
});

const file = (name: string) => new File([`The text of ${name}`], name, { type: 'text/plain' });

/** Uploads one document per name as `as`, answering their ids. */
async function upload(as: PaperStack, ...names: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const name of names)
    ids.push((await as.documents.upload({ body: { file: file(name) } })).id);
  return ids;
}

/** What `start` was refused with. */
async function refusalOf(start: Promise<unknown>): Promise<PaperStackError> {
  try {
    await start;
  } catch (error) {
    return error as PaperStackError;
  }
  throw new Error('The start was not refused.');
}

const start = (ps: TestEnvironment, key: string, documentIds: readonly string[], by?: PaperStack) =>
  ps.plugin.startListAction(key, { documentIds, ...(by ? { by } : {}) });

describe('starting a plugin list action', () => {
  it('makes one run whose job items are exactly the selected ids, input {}, worked by settle()', async () => {
    seen.length = 0;
    await using ps = await createTestEnvironment({ plugin, manifest });
    const member = await ps.addPerson({ name: 'Max Member', role: 'member' });
    const [first = '', second = ''] = await upload(ps.person, 'B.txt', 'A.txt');

    const run = await start(ps, 'retag-many', [first, second], member);
    expect(run).toMatchObject({
      job: 'retag',
      status: 'waiting',
      startedHow: 'list_action',
      command: null,
      input: {},
      items: [first, second],
      itemCount: 2,
    });
    await ps.settle();

    const startedBy = { id: expect.any(String) as string, name: 'Max Member' };
    expect(seen).toEqual([
      { run: { id: run.id, job: 'retag', startedBy }, input: {}, item: first },
      { run: { id: run.id, job: 'retag', startedBy }, input: {}, item: second },
    ]);
    expect(ps.jobRuns()).toEqual([{ ...run, status: 'finished', startedBy, doneCount: 2 }]);
  });

  it('starts a new run on every start, as the Owner when no one is named', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const [id = ''] = await upload(ps.person, 'A.txt');

    const one = await start(ps, 'retag-many', [id]);
    const two = await start(ps, 'retag-many', [id]);

    expect(one.id).not.toBe(two.id);
    expect(one.startedBy?.name).toBe('Omar Ali');
  });

  it('refuses no documents, over 1,000 or one twice with 400 validation_failed', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const [id = ''] = await upload(ps.person, 'A.txt');
    const many = Array.from({ length: 1001 }, () => crypto.randomUUID());

    const refusals = [
      await refusalOf(start(ps, 'retag-many', [])),
      await refusalOf(start(ps, 'retag-many', many)),
      await refusalOf(start(ps, 'retag-many', [id, id])),
    ];

    expect(refusals.map(({ status, code, problem }) => [status, code, problem.errors])).toEqual([
      [
        400,
        'validation_failed',
        [{ field: 'documentIds', message: 'Must name at least one document.' }],
      ],
      [
        400,
        'validation_failed',
        [{ field: 'documentIds', message: 'Must name at most 1,000 documents.' }],
      ],
      [
        400,
        'validation_failed',
        [{ field: 'documentIds', message: 'Must name each document once.' }],
      ],
    ]);
    expect(ps.jobRuns()).toEqual([]);
  });

  it('refuses a plugin that is off or needs settings, an unknown action, and a role lacking its needs', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const viewer = await ps.addPerson({ name: 'Vera Viewer', role: 'viewer' });
    const [id = ''] = await upload(ps.person, 'A.txt');

    const unknown = await refusalOf(start(ps, 'nope', [id]));
    const lacking = await refusalOf(start(ps, 'retag-many', [id], viewer));
    const peeked = await start(ps, 'peek', [id], viewer);
    await ps.plugin.disable();
    const off = await refusalOf(start(ps, 'retag-many', [id]));

    expect([unknown, lacking, off].map(({ status, code }) => [status, code])).toEqual([
      [404, 'plugin_list_action_not_found'],
      [403, 'not_allowed'],
      [409, 'plugin_off'],
    ]);
    expect(off.detail).toBe('Retagger is off right now.');
    expect(peeked.startedBy?.name).toBe('Vera Viewer');
  });

  it('refuses a plugin waiting for a required setting with 409 plugin_needs_settings', async () => {
    const needy = {
      ...manifest,
      settings: [{ key: 'apiKey', label: 'API key', type: 'secret', required: true }],
    };
    await using ps = await createTestEnvironment({ plugin, manifest: needy });
    const [id = ''] = await upload(ps.person, 'A.txt');

    const refusal = await refusalOf(start(ps, 'retag-many', [id]));

    expect(refusal).toMatchObject({ status: 409, code: 'plugin_needs_settings' });
    expect(refusal.problem).toMatchObject({ settings: ['apiKey'] });
  });

  it('starts nothing unless every document is in use, reached at the needed level and seen by plugins', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const member = await ps.addPerson({ name: 'Max Member', role: 'member' });
    const viewer = await ps.addPerson({ name: 'Vera Viewer', role: 'viewer' });
    const [fine = '', limited = '', trashed = ''] = await upload(
      ps.person,
      'Fine.txt',
      'Salary.txt',
      'Old.txt',
    );
    await ps.person.access.setDocumentLimited({ path: { id: limited }, body: { limited: true } });
    await ps.person.documents.moveToTrash({ path: { id: trashed } });

    const refusals = [
      await refusalOf(start(ps, 'retag-many', [fine, limited])),
      await refusalOf(start(ps, 'retag-many', [fine, trashed], member)),
      await refusalOf(start(ps, 'retag-many', [fine, crypto.randomUUID()])),
      await refusalOf(start(ps, 'retag-many', [fine, 'not-an-id'])),
    ];
    const viewed = await start(ps, 'peek', [fine], viewer);

    for (const refusal of refusals) {
      expect(refusal).toMatchObject({ status: 404, code: 'document_not_found' });
    }
    expect(ps.jobRuns().map(({ id }) => id)).toEqual([viewed.id]);
  });

  it('refuses a start past the cap of live runs with 409 plugin_too_many_runs', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const [id = ''] = await upload(ps.person, 'A.txt');
    for (let started = 0; started < 1000; started += 1) await start(ps, 'retag-many', [id]);

    const refusal = await refusalOf(start(ps, 'retag-many', [id]));

    expect(refusal).toMatchObject({ status: 409, code: 'plugin_too_many_runs' });
  });

  it('fails at once when `by` is no one this environment signed in', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const { PaperStack } = await import('@octabyte-io/paperstack-api-client');
    const stranger = new PaperStack({ url: 'http://elsewhere.invalid', token: 'x' });

    await expect(start(ps, 'retag-many', [crypto.randomUUID()], stranger)).rejects.toThrow(
      'A list action is started by ps.person or someone ps.addPerson added.',
    );
  });
});

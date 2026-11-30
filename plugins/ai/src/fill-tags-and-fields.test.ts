// Automatic fill of tags and fields (see `GLOSSARY.md`), on the SDK's test environment against the
// fake AI server: with Tags set to "Fill in automatically", AI adds each answered name that matches
// one of the organization's tags and isn't on the document yet, through its own token; it never
// removes a tag and never creates one, a new name waiting as a suggestion while "Allow new tags"
// is on and dropped while it is off. With Fields set so, it writes each checked value into a field
// still empty at the moment of writing; a field filled meanwhile keeps its value, the AI's waiting.
// A write that fails waits as a suggestion; a trashed document gets nothing; a new version never
// takes a tag off nor replaces a value AI filled. Each fill is a `filled` line the section shows.
import type { HandlerContext } from '@octabyte-io/paperstack-plugin-sdk';
import {
  createTestEnvironment,
  type TestEnvironment,
} from '@octabyte-io/paperstack-plugin-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import manifest from '../manifest.json' with { type: 'json' };
import {
  createdEntriesOf,
  fakeSettings,
  fieldsOf,
  invoiceAnswer,
  newVersion,
  slow,
  startAi,
  tagEntriesOf,
  tagListOf,
  tagNamesOf,
  tagsOf,
  suggestionsOf,
  upload,
} from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';
import { type FetchedDocument, fillAutomatically } from './automatic-fill.js';
import ai from './index.js';
import { settingsOf } from './setup.js';

/** The invoice's answer: tags and five fields, as the AI might send them. */
const answer = {
  ...invoiceAnswer,
  tags: ['Invoice', 'acme', 'Q3-2026'],
  fields: [
    { field: 'Customer', values: ['Acme Corporation'] },
    { field: 'Total', values: ['1200.00'] },
    { field: 'Due date', values: ['2026-12-01'] },
    { field: 'Paid', values: ['false'] },
    { field: 'Kind', values: ['Supplier'] },
    { field: 'Services', values: ['Hosting', 'Support'] },
  ],
};

let fake: FakeAiServer;
/** The test environments a test started, closed after it. */
let open: TestEnvironment[] = [];

beforeEach(async () => {
  fake = await startFakeAiServer();
  fake.answerWith({ answer });
});

afterEach(async () => {
  await Promise.all(open.map((ps) => ps.close()));
  open = [];
  await fake[Symbol.asyncDispose]();
});

/** Tags and Fields on Fill in automatically, Title and Description on Suggest. */
const filling = { tags: 'fill', fields: 'fill' };

/** The organization's tags and fields these tests use, by name. */
interface Organization {
  readonly tags: Readonly<Record<'invoice' | 'acme' | 'paid', string>>;
  readonly fields: Readonly<
    Record<'customer' | 'total' | 'dueDate' | 'paid' | 'kind' | 'services', string>
  >;
  readonly options: Readonly<Record<'supplier' | 'hosting' | 'support', string>>;
}

/** Makes the organization's tags and fields as the Owner. */
async function organization(ps: TestEnvironment): Promise<Organization> {
  const tag = async (name: string, color: 'blue' | 'green' | 'red') =>
    (await ps.person.tags.create({ body: { name, color } })).id;
  const field = async (name: string, type: 'text' | 'number' | 'date' | 'yes_no') =>
    (await ps.person.fields.create({ body: { name, type } })).id;
  const withOptions = async (name: string, type: 'select' | 'multi_select', names: string[]) => {
    const { id } = await ps.person.fields.create({ body: { name, type } });
    const ids: string[] = [];
    for (const option of names) {
      ids.push(
        (
          await ps.person.fields.createOption({
            path: { id },
            body: { name: option, color: 'teal' },
          })
        ).id,
      );
    }
    return { id, ids };
  };
  const kind = await withOptions('Kind', 'select', ['Supplier', 'Customer']);
  const services = await withOptions('Services', 'multi_select', ['Hosting', 'Support', 'Audit']);
  return {
    tags: {
      invoice: await tag('invoice', 'blue'),
      acme: await tag('acme', 'green'),
      paid: await tag('paid', 'red'),
    },
    fields: {
      customer: await field('Customer', 'text'),
      total: await field('Total', 'number'),
      dueDate: await field('Due date', 'date'),
      paid: await field('Paid', 'yes_no'),
      kind: kind.id,
      services: services.id,
    },
    options: {
      supplier: kind.ids[0] ?? '',
      hosting: services.ids[0] ?? '',
      support: services.ids[1] ?? '',
    },
  };
}

/** AI on the fake with Tags and Fields filling and `settings` on top, and the organization's tags and fields. */
async function started(settings: Record<string, string | boolean> = {}) {
  const ps = await startAi({
    settings: { ...fakeSettings(fake.address), ...filling, ...settings },
  });
  open.push(ps);
  return { ps, org: await organization(ps) };
}

const invoiceText = 'INVOICE 1042\nAcme Corporation\nTotal due: 1,200.00 EUR';

/** Uploads "invoice-1042.pdf", gives it `before` to do, and has its words read for the next settle. */
async function uploaded(ps: TestEnvironment, before?: (id: string) => Promise<void>) {
  const id = await upload(ps, 'invoice-1042.pdf');
  await before?.(id);
  ps.setText(id, invoiceText);
  return id;
}

/** The document's field values now, by field id. */
async function valuesOf(ps: TestEnvironment, id: string) {
  const { values } = await ps.person.documents.get({ path: { id } });
  return Object.fromEntries(values.map(({ fieldId, value }) => [fieldId, value]));
}

/** The `filled` lines of the `suggestions` call's answer on document `id`. */
const filledOf = async (ps: TestEnvironment, id: string) =>
  ((await suggestionsOf(ps, id)) as unknown as { filled: Record<string, unknown>[] }).filled;

/** A promise held until `release` is called, for the fake to answer then. */
function held() {
  let release = () => {};
  const until = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    until,
    release: () => {
      release();
    },
  };
}

describe('Automatic fill of tags', slow, () => {
  it('adds the matching existing tags as the AI plugin, keeping those on, creating none', async () => {
    const { ps, org } = await started({ fields: 'off' });
    const id = await uploaded(ps, async (doc) => {
      await ps.person.documents.addTag({ path: { id: doc, tagId: org.tags.paid } });
    });
    await ps.settle();

    expect(await tagNamesOf(ps, id)).toEqual(expect.arrayContaining(['paid', 'invoice', 'acme']));
    expect(await tagNamesOf(ps, id)).toHaveLength(3);
    expect(await tagListOf(ps)).toEqual(['acme', 'invoice', 'paid']);
    expect(
      (await createdEntriesOf(ps)).map(({ kind, throughPlugin }) => [kind, throughPlugin]),
    ).toEqual([
      ['person', null],
      ['person', null],
      ['person', null],
    ]);
    const added = (await tagEntriesOf(ps)).filter(({ kind }) => kind === 'plugin');
    expect(added).toMatchObject([
      { activity: 'document.tag_added' },
      { activity: 'document.tag_added' },
    ]);
    expect((await tagEntriesOf(ps)).map(({ activity }) => activity)).not.toContain(
      'document.tag_removed',
    );
    expect(await tagsOf(ps, id)).toMatchObject([
      { name: 'Q3-2026', new: true, state: 'suggested' },
    ]);
    expect(await filledOf(ps, id)).toMatchObject([
      {
        kind: 'tag',
        tagId: org.tags.invoice,
        value: 'invoice',
        color: 'blue',
        changedSince: false,
      },
      { kind: 'tag', tagId: org.tags.acme, value: 'acme', color: 'green', changedSince: false },
    ]);
  });

  it('drops an unmatched name while Allow new tags is off, still creating none', async () => {
    const { ps } = await started({ newTags: false, fields: 'off' });
    const id = await uploaded(ps);
    await ps.settle();

    expect((await tagNamesOf(ps, id)).toSorted()).toEqual(['acme', 'invoice']);
    expect(await tagListOf(ps)).toEqual(['acme', 'invoice', 'paid']);
    expect(await tagsOf(ps, id)).toEqual([]);
  });

  it('shows a tag taken off since as changed since', async () => {
    const { ps, org } = await started({ fields: 'off' });
    const id = await uploaded(ps);
    await ps.settle();
    await ps.person.documents.removeTag({ path: { id, tagId: org.tags.acme } });

    const [invoice, acme] = await filledOf(ps, id);
    expect(invoice).toMatchObject({ kind: 'tag', value: 'invoice', changedSince: false });
    expect(acme).toMatchObject({ kind: 'tag', value: 'acme' });
    expect(acme?.['changedSince']).toBe(true);
  });

  it('never takes a tag off on a new version, adding only what matches anew', async () => {
    fake.answerInTurn(
      { answer: { ...answer, tags: ['invoice'] } },
      { answer: { ...answer, tags: ['acme'] } },
    );
    const { ps } = await started({ fields: 'off' });
    const id = await uploaded(ps);
    await ps.settle();
    await newVersion(ps, id, 'invoice-1042-corrected.pdf');
    ps.setText(id, `${invoiceText} (corrected)`);
    await ps.settle();

    expect((await tagNamesOf(ps, id)).toSorted()).toEqual(['acme', 'invoice']);
    expect((await filledOf(ps, id)).map(({ value }) => value)).toEqual(['invoice', 'acme']);
  });
});

describe('Automatic fill of fields', slow, () => {
  it('fills each empty field in its own form, as the AI plugin', async () => {
    const { ps, org } = await started({ tags: 'off' });
    const id = await uploaded(ps);
    await ps.settle();

    expect(await valuesOf(ps, id)).toEqual({
      [org.fields.customer]: 'Acme Corporation',
      [org.fields.total]: '1200.00',
      [org.fields.dueDate]: '2026-12-01',
      [org.fields.paid]: false,
      [org.fields.kind]: org.options.supplier,
      [org.fields.services]: [org.options.hosting, org.options.support],
    });
    expect(await fieldsOf(ps, id)).toEqual([]);
    const { items } = await ps.person.auditLog.list({
      query: { activity: ['document.field_set'] },
    });
    expect(items.length).toBeGreaterThanOrEqual(6);
    expect(new Set(items.map(({ doer }) => doer.kind))).toEqual(new Set(['plugin']));
    expect(await filledOf(ps, id)).toMatchObject([
      { kind: 'field', fieldId: org.fields.customer, name: 'Customer', type: 'text' },
      { kind: 'field', fieldId: org.fields.total, value: '1200.00', type: 'number' },
      { kind: 'field', fieldId: org.fields.dueDate, value: '2026-12-01', type: 'date' },
      { kind: 'field', fieldId: org.fields.paid, value: 'false', type: 'yes_no' },
      { kind: 'field', fieldId: org.fields.kind, value: org.options.supplier, type: 'select' },
      {
        kind: 'field',
        fieldId: org.fields.services,
        value: JSON.stringify([org.options.hosting, org.options.support]),
        type: 'multi_select',
      },
    ]);
  });

  it('leaves a field with a value at the start alone', async () => {
    const { ps, org } = await started({ tags: 'off' });
    const id = await uploaded(ps, async (doc) => {
      await ps.person.documents.setFieldValue({
        path: { id: doc, fieldId: org.fields.customer },
        body: { value: 'Acme Ltd' },
      });
    });
    await ps.settle();

    expect((await valuesOf(ps, id))[org.fields.customer]).toBe('Acme Ltd');
    expect((await filledOf(ps, id)).map(({ name }) => name)).not.toContain('Customer');
  });

  it('keeps a value typed while the AI answered, the AI’s waiting', async () => {
    const answered = held();
    fake.answerWith({ answer, heldUntil: answered.until });
    const { ps, org } = await started({ tags: 'off' });
    const id = await uploaded(ps);
    const settled = ps.settle();
    await fake.untilReceived(1);
    await ps.person.documents.setFieldValue({
      path: { id, fieldId: org.fields.customer },
      body: { value: 'Acme Ltd' },
    });
    await ps.person.documents.addFieldOption({
      path: { id, fieldId: org.fields.services, optionId: org.options.hosting },
    });
    answered.release();
    await settled;

    const values = await valuesOf(ps, id);
    expect(values[org.fields.customer]).toBe('Acme Ltd');
    expect(values[org.fields.services]).toEqual([org.options.hosting]);
    expect(values[org.fields.total]).toBe('1200.00');
    expect(
      (await fieldsOf(ps, id)).map(({ name, value, state }) => ({ name, value, state })),
    ).toEqual([
      {
        name: 'Services',
        value: JSON.stringify([org.options.hosting, org.options.support]),
        state: 'suggested',
      },
      { name: 'Customer', value: 'Acme Corporation', state: 'suggested' },
    ]);
  });

  it('shows a value changed since, and never replaces a filled one on a new version', async () => {
    fake.answerInTurn(
      { answer: { ...answer, fields: [{ field: 'Customer', values: ['Acme Corporation'] }] } },
      { answer: { ...answer, fields: [{ field: 'Customer', values: ['Northwind'] }] } },
    );
    const { ps, org } = await started({ tags: 'off' });
    const id = await uploaded(ps);
    await ps.settle();
    await newVersion(ps, id, 'invoice-1042-corrected.pdf');
    ps.setText(id, `${invoiceText} (corrected)`);
    await ps.settle();

    expect((await valuesOf(ps, id))[org.fields.customer]).toBe('Acme Corporation');
    expect(fake.received.at(-1)?.body).not.toContain(String.raw`\"Customer\" (text`);
    await ps.person.documents.setFieldValue({
      path: { id, fieldId: org.fields.customer },
      body: { value: 'Acme Ltd' },
    });
    const [customer] = await filledOf(ps, id);
    expect(customer).toMatchObject({ kind: 'field', name: 'Customer' });
    expect(customer?.['changedSince']).toBe(true);
  });

  it('leaves a date and time with no zone waiting, as only a person’s clock makes it a moment', async () => {
    fake.answerWith({
      answer: { ...answer, fields: [{ field: 'Received', values: ['2026-11-04T09:30'] }] },
    });
    const { ps } = await started({ tags: 'off' });
    await ps.person.fields.create({ body: { name: 'Received', type: 'date_time' } });
    const id = await uploaded(ps);
    await ps.settle();

    expect(await filledOf(ps, id)).toEqual([]);
    expect(await fieldsOf(ps, id)).toMatchObject([
      { name: 'Received', value: '2026-11-04T09:30', state: 'suggested' },
    ]);
  });
});

describe('Automatic fill of tags and fields, when it may not write', slow, () => {
  it('leaves every tag and value waiting without documents:write (insufficient_scope)', async () => {
    const ps = await createTestEnvironment({
      plugin: ai,
      manifest: { ...manifest, scopes: ['tags:write'] },
      settings: { ...fakeSettings(fake.address), ...filling },
    });
    open.push(ps);
    const org = await organization(ps);
    const id = await uploaded(ps);
    await ps.settle();

    expect(await tagNamesOf(ps, id)).toEqual([]);
    expect(await valuesOf(ps, id)).toEqual({});
    expect((await tagsOf(ps, id)).map(({ tagId }) => tagId)).toEqual([
      org.tags.invoice,
      org.tags.acme,
      null,
    ]);
    expect(await fieldsOf(ps, id)).toHaveLength(6);
    expect(await filledOf(ps, id)).toEqual([]);
    expect(ps.jobRuns()).toMatchObject([{ status: 'finished', failedItems: [] }]);
  });

  it('writes nothing on a document moved to the trash while the AI answered', async () => {
    const answered = held();
    fake.answerWith({ answer, heldUntil: answered.until });
    const { ps } = await started();
    const id = await uploaded(ps);
    const settled = ps.settle();
    await fake.untilReceived(1);
    await ps.person.documents.moveToTrash({ path: { id } });
    answered.release();
    await settled;
    await ps.person.trash.restoreDocument({ path: { id } });

    expect(await tagNamesOf(ps, id)).toEqual([]);
    expect(await valuesOf(ps, id)).toEqual({});
    expect(await filledOf(ps, id)).toEqual([]);
  });
});

describe('a tag or field write that fails', () => {
  /** A document as AI fetches it: current, carrying no tag, with no values. */
  const fetched = { versionId: 'v1', tags: [], values: [] } as unknown as FetchedDocument;

  it('fills nothing for that one, and goes on with the next', async () => {
    const writes: string[] = [];
    const written = { updatedAt: '2026-11-04T10:00:00.000Z', values: [] };
    const ctx = {
      api: {
        documents: {
          addTag: ({ path }: { path: { tagId: string } }) => {
            writes.push(path.tagId);
            if (path.tagId === 't1') return Promise.reject(new Error('Gone.'));
            return Promise.resolve(written);
          },
          setFieldValue: ({ path }: { path: { fieldId: string } }) => {
            writes.push(path.fieldId);
            if (path.fieldId === 'f1') return Promise.reject(new Error('Refused.'));
            return Promise.resolve({
              ...written,
              values: [{ fieldId: path.fieldId, value: 'Acme Corporation' }],
            });
          },
        },
      },
    } as unknown as HandlerContext;

    const filled = await fillAutomatically(ctx, {
      documentId: 'd1',
      versionId: 'v1',
      answer: { title: undefined, description: undefined },
      tags: [
        { tagId: 't1', name: 'invoice' },
        { tagId: 't2', name: 'acme' },
      ],
      fields: [
        { fieldId: 'f1', type: 'text', value: 'Acme Corporation' },
        { fieldId: 'f2', type: 'text', value: 'Acme Corporation' },
      ],
      settings: settingsOf({ settings: filling }),
      decided: () => false,
      fetch: () => Promise.resolve(fetched),
    });

    expect(writes).toEqual(['t1', 't2', 'f1', 'f2']);
    expect(filled.fills).toMatchObject([
      { kind: 'tag', tagId: 't2', value: 'acme' },
      { kind: 'field', fieldId: 'f2', value: 'Acme Corporation' },
    ]);
  });
});

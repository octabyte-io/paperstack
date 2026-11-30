// @vitest-environment jsdom
// "Accept all" in AI's "AI suggestions" section with field value suggestions, run for real on the
// test environment against the fake AI server: after the title and the description it fills every
// field still empty, one of each type, as the person who clicked (ADR 0123), never a field with a
// value typed by hand nor a multi-select with an option picked by hand, which stay waiting. One
// that couldn't be saved is removed and named in the summary note; any other failure leaves it
// waiting. The browser is in Berlin, so a zone-less moment is saved in Berlin time.
import { sectionProps, type TestSectionProps } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { fakeSettings, fieldsOf, invoiceAnswer, slow, startAi } from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';
import { RefreshingSection } from '../testing/refreshing.js';
import {
  expectThemeColoursOnly,
  fieldStatesOf,
  pressIn,
  themes,
  valueEntriesOf,
  valueOf,
} from '../testing/field-section.js';

process.env.TZ = 'Europe/Berlin';

let fake: FakeAiServer;

beforeEach(async () => {
  fake = await startFakeAiServer();
  fake.answerWith({
    answer: {
      ...invoiceAnswer,
      fields: [
        { field: 'Customer', values: ['Acme Corporation'] },
        { field: 'Reference', values: ['REF-9'] },
        { field: 'Total', values: ['4250.00'] },
        { field: 'Due Date', values: ['2026-10-20'] },
        { field: 'Signed At', values: ['2026-03-12T09:30'] },
        { field: 'Portal', values: ['acme.com'] },
        { field: 'Paid', values: ['true'] },
        { field: 'Status', values: ['Paid'] },
        { field: 'Services', values: ['Consulting', 'Hosting'] },
        { field: 'Extras', values: ['Support'] },
      ],
    },
  });
});

afterEach(async () => {
  cleanup();
  delete document.documentElement.dataset['theme'];
  await fake[Symbol.asyncDispose]();
});

/** The fields made, each of its type, with its options, if any. */
const fieldsMade = [
  ['Customer', 'text'],
  ['Reference', 'text'],
  ['Total', 'number'],
  ['Due Date', 'date'],
  ['Signed At', 'date_time'],
  ['Portal', 'link'],
  ['Paid', 'yes_no'],
  ['Status', 'select', ['Paid', 'Open']],
  ['Services', 'multi_select', ['Consulting', 'Hosting', 'Support']],
  ['Extras', 'multi_select', ['Support', 'Training']],
] as const;

/** The section's `api` with some of its document calls swapped. */
type Swapped = (
  documents: TestSectionProps['api']['documents'],
) => Partial<TestSectionProps['api']['documents']>;

/** An api refusal as PaperStack answers one, with `code`. */
const refusal = (code: string, detail: string) =>
  Object.assign(new Error(code), { name: 'PaperStackError', code, detail, problem: {} });

/**
 * AI on the fake suggesting the title, the description and a value for each field made, one of
 * each type, on the invoice; then, by hand, "REF-1" typed into Reference and Training picked in
 * Extras; and the section drawn for Ali, a Member, its `api`'s document calls swapped by `swap`.
 */
async function drawnForAli(swap: Swapped = () => ({})) {
  const ps = await startAi({ settings: fakeSettings(fake.address) });
  const ids: Record<string, string> = {};
  const options: Record<string, string> = {};
  for (const [name, type, optionNames = []] of fieldsMade) {
    const field = await ps.person.fields.create({ body: { name, type } });
    ids[name] = field.id;
    for (const option of optionNames) {
      const added = await ps.person.fields.createOption({
        path: { id: field.id },
        body: { name: option },
      });
      options[`${name}/${option}`] = added.id;
    }
  }
  const folder = await ps.person.folders.create({ body: { name: 'Invoices', parentId: null } });
  const file = new File(['%PDF-1.7'], 'invoice-1042.pdf', { type: 'application/pdf' });
  const { id } = await ps.person.documents.upload({ query: { folder: folder.id }, body: { file } });
  ps.setText(id, 'INVOICE 1042\nAcme Corporation');
  await ps.settle();
  const idOf = (name: string) => ids[name] ?? '';
  await ps.person.documents.setFieldValue({
    path: { id, fieldId: idOf('Reference') },
    body: { value: 'REF-1' },
  });
  await ps.person.documents.addFieldOption({
    path: { id, fieldId: idOf('Extras'), optionId: options['Extras/Training'] ?? '' },
  });
  const document = { id, title: 'invoice-1042', extension: 'pdf', folderId: folder.id, tagIds: [] };
  const props = sectionProps({ env: ps, document, role: 'member', person: { name: 'Ali Khan' } });
  const documents = { ...props.api.documents, ...swap(props.api.documents) };
  const api = new Proxy(props.api, {
    get: (target, key, receiver) =>
      key === 'documents' ? documents : (Reflect.get(target, key, receiver) as unknown),
  });
  render(<RefreshingSection {...props} api={api} />);
  await screen.findByRole('list', { name: 'Suggested field values' });
  return {
    ps,
    id,
    idOf,
    options,
    folderId: folder.id,
    props,
    [Symbol.asyncDispose]: () => ps.close(),
  };
}

/** Presses Accept all, and answers the summary note it ends with. */
async function acceptAll(): Promise<string> {
  fireEvent.click(screen.getByRole('button', { name: 'Accept all' }));
  const note = await screen.findByRole('status', {}, { timeout: 20_000 });
  return note.firstElementChild?.textContent ?? '';
}

/** Every field suggestion waiting, as on the invoice before any Accept. */
const allWaiting = Object.fromEntries(fieldsMade.map(([name]) => [name, 'suggested']));

describe('Accept all with field values', slow, () => {
  it('fills every empty field, one of each type, as the person, and skips the ones with a value', async () => {
    await using ali = await drawnForAli();
    const { ps, id, idOf, options, props } = ali;

    expect(await acceptAll()).toBe('Accepted the title and the description. Saved 8 fields.');

    const values = await Promise.all(fieldsMade.map(([name]) => valueOf(ps, id, idOf(name))));
    expect(values).toEqual([
      'Acme Corporation',
      'REF-1',
      '4250.00',
      '2026-10-20',
      '2026-03-12T08:30:00.000Z',
      'https://acme.com',
      true,
      options['Status/Paid'],
      [options['Services/Consulting'], options['Services/Hosting']],
      [options['Extras/Training']],
    ]);
    expect(await fieldStatesOf(ps, id)).toEqual({
      ...Object.fromEntries(fieldsMade.map(([name]) => [name, 'accepted'])),
      Reference: 'suggested',
      Extras: 'suggested',
    });
    const throughAi = (await valueEntriesOf(ps)).filter(({ throughPlugin }) => throughPlugin);
    expect(throughAi.length).toBeGreaterThanOrEqual(8);
    for (const entry of throughAi) {
      expect(entry).toEqual({ by: 'Ali Khan', kind: 'person', throughPlugin: 'ai' });
    }
    expect(props.recorded.refreshes).toBeGreaterThanOrEqual(8);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('listitem', { name: 'Reference' }).textContent).toMatch(/Accept/u);
  });

  it.each(themes)(
    'removes a value PaperStack refuses, naming it in the summary, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      await using ali = await drawnForAli((documents) => ({
        setFieldValue: (input) =>
          input.path.fieldId === ali.idOf('Customer')
            ? Promise.reject(refusal('validation_failed', 'This value doesn’t fit the field.'))
            : documents.setFieldValue(input),
      }));
      const { ps, id, idOf } = ali;

      expect(await acceptAll()).toBe(
        "Accepted the title and the description. Saved 7 of 8 fields. 'Customer' couldn't be saved.",
      );

      expect(await valueOf(ps, id, idOf('Customer'))).toBeUndefined();
      expect(await fieldStatesOf(ps, id)).not.toHaveProperty('Customer');
      expect((await fieldStatesOf(ps, id))['Total']).toBe('accepted');
      expect(screen.queryByRole('listitem', { name: 'Customer' })).toBeNull();
      expectThemeColoursOnly();
    },
  );

  it('takes an open Edit box’s value once the field’s rule takes it, and keeps one it refuses waiting', async () => {
    await using ali = await drawnForAli();
    const { ps, id, idOf } = ali;
    pressIn('Customer', 'Edit');
    fireEvent.change(screen.getByRole('textbox', { name: 'Customer' }), {
      target: { value: '  Acme Corporation GmbH ' },
    });
    pressIn('Total', 'Edit');
    fireEvent.change(screen.getByRole('textbox', { name: 'Total' }), {
      target: { value: '4.250,00' },
    });

    expect(await acceptAll()).toMatch(
      /^Accepted the title and the description\. Saved 7 of 8 fields\. Couldn’t save Total: .+/u,
    );

    expect(await valueOf(ps, id, idOf('Customer'))).toBe('Acme Corporation GmbH');
    expect(await valueOf(ps, id, idOf('Total'))).toBeUndefined();
    const states = await fieldStatesOf(ps, id);
    expect(states['Customer']).toBe('accepted');
    expect(states['Total']).toBe('suggested');
    const customer = (await fieldsOf(ps, id)).find(({ name }) => name === 'Customer');
    expect(customer).toMatchObject({ edited: true });
  });

  it('keeps a value waiting that failed for another reason, saying why', async () => {
    await using ali = await drawnForAli((documents) => ({
      setFieldValue: (input) =>
        input.path.fieldId === ali.idOf('Total')
          ? Promise.reject(new TypeError('fetch failed'))
          : documents.setFieldValue(input),
    }));
    const { ps, id } = ali;

    expect(await acceptAll()).toBe(
      'Accepted the title and the description. Saved 7 of 8 fields. Couldn’t save Total: PaperStack couldn’t be reached.',
    );

    expect((await fieldStatesOf(ps, id))['Total']).toBe('suggested');
  });

  it('leaves every field waiting for someone who can no longer edit the document, and says so', async () => {
    await using ali = await drawnForAli();
    const { ps, id, folderId, props } = ali;
    await ps.person.access.setFolderPerson({
      path: { id: folderId, userId: props.person.id },
      body: { level: 'view' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Accept all' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'You can no longer edit this document.',
    );
    expect(await fieldStatesOf(ps, id)).toEqual(allWaiting);
  });

  it('leaves the fields waiting once the document went to the trash as they are saved', async () => {
    await using ali = await drawnForAli((documents) => ({
      setFieldValue: async (input) => {
        await ali.ps.person.documents.moveToTrash({ path: { id: ali.id } });
        return documents.setFieldValue(input);
      },
    }));
    const { ps, id } = ali;

    fireEvent.click(screen.getByRole('button', { name: 'Accept all' }));

    expect(
      await screen.findByText('Restore the document to accept or reject suggestions.'),
    ).toBeDefined();
    await ps.person.trash.restoreDocument({ path: { id } });
    expect(await fieldStatesOf(ps, id)).toEqual(allWaiting);
    expect(await valueEntriesOf(ps)).toHaveLength(2);
  });
});

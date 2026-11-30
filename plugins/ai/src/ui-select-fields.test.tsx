// @vitest-environment jsdom
// Select field value suggestions in AI's "AI suggestions" section: with the `suggestions` call's
// answer set, the suggested option drawn as its coloured pill in light and dark mode, and Edit
// opening a picker of the field's own options only; and run for real on the test environment
// against the fake AI server, where Accept writes the option as the person who clicked, replacing
// one chosen by hand, and an option deleted meanwhile removes the suggestion with a note.
import {
  sectionProps,
  type SetAnswer,
  type TestEnvironment,
} from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import manifest from '../manifest.json' with { type: 'json' };
import { fakeSettings, fieldsOf, invoiceAnswer, slow, startAi } from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';
import { ago, pressIn, SuggestionsSection, valueOf } from '../testing/field-section.js';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset['theme'];
});

const paid = { id: crypto.randomUUID(), name: 'Paid', color: 'green' };
const open = { id: crypto.randomUUID(), name: 'Open', color: 'amber' };
const overdue = { id: crypto.randomUUID(), name: 'Overdue', color: 'red' };

/** Status, a select field, suggested `value` (an option's id), waiting unless `changes` decide it. */
const status = (
  value: string,
  now: string | null = null,
  changes: Record<string, unknown> = {},
) => ({
  id: crypto.randomUUID(),
  state: 'suggested',
  versionNumber: 1,
  decidedAt: null,
  decidedBy: null,
  fieldId: crypto.randomUUID(),
  name: 'Status',
  type: 'select',
  value,
  now,
  edited: false,
  options: [paid, open, overdue],
  ...changes,
});

/** A `suggestions` answer of a done run with only `fields`. */
const answerWith = (...fields: ReturnType<typeof status>[]) => ({
  setUp: true,
  provider: 'OpenAI',
  versionNumber: 1,
  justAdded: false,
  noWordsYet: false,
  newerWords: false,
  now: { title: 'invoice-1042', description: '', tagIds: [] },
  run: { state: 'done', reason: null, versionNumber: 1, startedAt: ago(13), finishedAt: ago(12) },
  suggestions: [],
  tags: [],
  fields,
});

/** The section drawn for a Member, the `suggestions` call answering `answer`. */
function drawn(answer: SetAnswer) {
  render(<SuggestionsSection {...sectionProps({ manifest, calls: { suggestions: answer } })} />);
}

/** Expects every colour drawn inline to follow the page's theme, a tag colour mixed into it. */
function expectThemeColoursOnly() {
  for (const element of document.body.querySelectorAll<HTMLElement>('[style]')) {
    for (const name of ['color', 'background', 'background-color', 'border-color']) {
      const colour = element.style.getPropertyValue(name);
      if (colour === '') continue;
      expect(colour).toMatch(
        /^var\(--[\w-]+\)$|^transparent$|^color-mix\(in srgb, var\(--tag-[a-z]+\) \d+%, var\(--[\w-]+\)\)$/u,
      );
    }
  }
}

/** The Status row. */
const statusRow = () => screen.getByRole('listitem', { name: 'Status' });

describe('Select value suggestions in the “AI suggestions” section', () => {
  it.each(['light', 'dark'])(
    'shows the suggested option as its coloured pill, a chosen one struck through, Accept saying Replace, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({ answer: answerWith(status(paid.id, open.id)) });

      await screen.findByRole('list', { name: 'Suggested field values' });
      expect(statusRow().textContent).toBe('StatusOpen → PaidAcceptEditReject');
      expect(within(statusRow()).getByText('Open').closest('del')).not.toBeNull();
      const pill = within(statusRow()).getByText('Paid').parentElement;
      expect(pill?.style.background).toContain('var(--tag-green)');
      expect(screen.getByRole('button', { name: 'Accept' }).title).toBe('Replace');
      expectThemeColoursOnly();
    },
  );

  it.each(['light', 'dark'])(
    'opens a picker of the field’s own options on Edit, the suggested one chosen, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({ answer: answerWith(status(paid.id)) });

      fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));

      const picker = within(statusRow()).getByRole('combobox', { name: 'Status' });
      const options = within(picker).getAllByRole('option');
      expect(options.map((option) => option.textContent)).toEqual(['Paid', 'Open', 'Overdue']);
      expect((picker as HTMLSelectElement).value).toBe(paid.id);
      expect(within(statusRow()).queryByRole('textbox')).toBeNull();
      expectThemeColoursOnly();
    },
  );

  it('shows an accepted option as its pill with a tick, and a rejected one struck through', async () => {
    drawn({
      answer: answerWith(
        status(paid.id, null, {
          state: 'accepted',
          decidedAt: ago(3),
          decidedBy: { you: true, name: 'Ali Khan' },
        }),
        status(overdue.id, null, {
          name: 'Reminder',
          state: 'rejected',
          decidedAt: ago(3),
          decidedBy: { you: false, name: 'Sara' },
        }),
      ),
    });

    await screen.findByRole('list', { name: 'Suggested field values' });
    expect(within(statusRow()).getByRole('img', { name: 'Accepted' })).toBeDefined();
    expect(within(statusRow()).getByText('Paid').parentElement?.style.background).toContain(
      'var(--tag-green)',
    );
    const reminder = screen.getByRole('listitem', { name: 'Reminder' });
    expect(within(reminder).getByText('Overdue').closest('del')).not.toBeNull();
  });

  it('shows HTML in an option name as text, running nothing', async () => {
    const html = { id: crypto.randomUUID(), name: '<img src=x onerror="alert(1)">', color: 'blue' };
    drawn({ answer: answerWith(status(html.id, null, { options: [html, paid] })) });

    await screen.findByRole('list', { name: 'Suggested field values' });
    expect(within(statusRow()).getByText(html.name)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(within(statusRow()).getByRole('option', { name: html.name })).toBeDefined();
    expect(document.body.querySelector('img[src="x"]')).toBeNull();
  });
});

let fake: FakeAiServer;

/**
 * AI on the fake suggesting "Paid" for Status, a select field of Paid, Open and Overdue, on the
 * invoice whose Status `before` may then set by hand, and the section drawn for Ali, a Member.
 */
async function drawnForAli(
  before?: (
    set: (optionId: string) => Promise<void>,
    options: Record<string, string>,
  ) => Promise<void>,
) {
  const ps = await startAi({ settings: fakeSettings(fake.address) });
  const field = await ps.person.fields.create({ body: { name: 'Status', type: 'select' } });
  const options: Record<string, string> = {};
  for (const name of ['Paid', 'Open', 'Overdue']) {
    const added = await ps.person.fields.createOption({ path: { id: field.id }, body: { name } });
    options[name] = added.id;
  }
  const file = new File(['%PDF-1.7'], 'invoice-1042.pdf', { type: 'application/pdf' });
  const { id } = await ps.person.documents.upload({ body: { file } });
  const set = async (optionId: string) => {
    await ps.person.documents.setFieldValue({
      path: { id, fieldId: field.id },
      body: { value: optionId },
    });
  };
  ps.setText(id, 'INVOICE 1042\nPaid');
  await ps.settle();
  await before?.(set, options);
  const document = { id, title: 'invoice-1042', extension: 'pdf', folderId: null, tagIds: [] };
  const props = sectionProps({ env: ps, document, role: 'member', person: { name: 'Ali Khan' } });
  render(<SuggestionsSection {...props} />);
  await screen.findByRole('list', { name: 'Suggested field values' });
  return { ps, id, fieldId: field.id, options, [Symbol.asyncDispose]: () => ps.close() };
}

/** The value changes in the audit log: who made them, of what kind, and through which plugin. */
const valueEntriesOf = async (ps: TestEnvironment) =>
  (await ps.person.auditLog.list({ query: { activity: ['document.field_set'] } })).items.map(
    ({ doer, throughPlugin }) => ({ by: doer.name, kind: doer.kind, throughPlugin }),
  );

describe('Deciding select values for real', slow, () => {
  beforeEach(async () => {
    fake = await startFakeAiServer();
    fake.answerWith({
      answer: { ...invoiceAnswer, fields: [{ field: 'Status', values: ['paid'] }] },
    });
  });

  afterEach(async () => {
    await fake[Symbol.asyncDispose]();
  });

  it('replaces an option chosen by hand with the accepted one, as the person who clicked', async () => {
    await using ali = await drawnForAli((set, options) => set(options['Open'] ?? ''));
    const { ps, id, fieldId, options } = ali;
    expect(statusRow().textContent).toBe('StatusOpen → PaidAcceptEditReject');

    pressIn('Status', 'Accept');

    await waitFor(async () => {
      expect((await fieldsOf(ps, id))[0]?.state).toBe('accepted');
    });
    expect(await valueOf(ps, id, fieldId)).toBe(options['Paid']);
    expect((await valueEntriesOf(ps)).at(0)).toEqual({
      by: 'Ali Khan',
      kind: 'person',
      throughPlugin: 'ai',
    });
  });

  it('accepts another option picked with Edit, marked as edited', async () => {
    await using ali = await drawnForAli();
    const { ps, id, fieldId, options } = ali;

    pressIn('Status', 'Edit');
    fireEvent.change(within(statusRow()).getByRole('combobox', { name: 'Status' }), {
      target: { value: options['Overdue'] },
    });
    pressIn('Status', 'Accept');

    await waitFor(async () => {
      expect((await fieldsOf(ps, id))[0]).toMatchObject({
        state: 'accepted',
        value: options['Overdue'],
        edited: true,
      });
    });
    expect(await valueOf(ps, id, fieldId)).toBe(options['Overdue']);
  });

  it('removes the suggestion with a note when its option was deleted meanwhile, writing nothing', async () => {
    await using ali = await drawnForAli();
    const { ps, id, fieldId, options } = ali;
    await ps.person.fields.deleteOption({ path: { id: fieldId, optionId: options['Paid'] ?? '' } });

    pressIn('Status', 'Accept');

    expect(
      await screen.findByText('This value couldn’t be saved, so the suggestion was removed.'),
    ).toBeDefined();
    expect(await valueOf(ps, id, fieldId)).toBeUndefined();
    expect(await valueEntriesOf(ps)).toEqual([]);
  });
});

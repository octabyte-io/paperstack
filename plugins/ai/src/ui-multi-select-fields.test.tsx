// @vitest-environment jsdom
// Multi-select field value suggestions in AI's "AI suggestions" section: with the `suggestions`
// call's answer set, the suggested options drawn as coloured pills in light and dark mode, beside
// options picked by hand only the ones it adds ("+ Consulting + Hosting") with Accept saying Add,
// and Edit opening a picker of several of the field's own options; and run for real on the test
// environment against the fake AI server, where Accept adds only the missing options as the person
// who clicked, keeping the ones picked by hand, skips an option deleted meanwhile while adding the
// rest, and removes the suggestion with a note when every one was deleted.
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
import { ago, pressIn, SuggestionsSection } from '../testing/field-section.js';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset['theme'];
});

const consulting = { id: crypto.randomUUID(), name: 'Consulting', color: 'green' };
const hosting = { id: crypto.randomUUID(), name: 'Hosting', color: 'blue' };
const support = { id: crypto.randomUUID(), name: 'Support', color: 'red' };

/** The option ids `ids`, as the `suggestions` call answers a multi-select value. */
const listOf = (...ids: string[]) => JSON.stringify(ids);

/**
 * Services, a multi-select field, suggested the options `value` (a list of ids), beside the
 * options `now` picked by hand, waiting unless `changes` decide it.
 */
const services = (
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
  name: 'Services',
  type: 'multi_select',
  value,
  now,
  edited: false,
  options: [consulting, hosting, support],
  ...changes,
});

/** A `suggestions` answer of a done run with only `fields`. */
const answerWith = (...fields: ReturnType<typeof services>[]) => ({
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

/** The Services row. */
const servicesRow = () => screen.getByRole('listitem', { name: 'Services' });

/** The colour of the pill named `name` in the Services row. */
const pillColourOf = (name: string) =>
  within(servicesRow()).getByText(name).parentElement?.style.background;

describe('Multi-select value suggestions in the “AI suggestions” section', () => {
  it.each(['light', 'dark'])(
    'shows the suggested options as coloured pills, Accept saying Use for an empty field, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({ answer: answerWith(services(listOf(consulting.id, hosting.id))) });

      await screen.findByRole('list', { name: 'Suggested field values' });
      expect(servicesRow().textContent).toBe('ServicesConsulting HostingAcceptEditReject');
      expect(pillColourOf('Consulting')).toContain('var(--tag-green)');
      expect(pillColourOf('Hosting')).toContain('var(--tag-blue)');
      expect(screen.getByRole('button', { name: 'Accept' }).title).toBe('Use');
      expectThemeColoursOnly();
    },
  );

  it.each(['light', 'dark'])(
    'shows only what it adds beside options picked by hand, Accept saying Add, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({
        answer: answerWith(
          services(listOf(consulting.id, hosting.id, support.id), listOf(support.id)),
        ),
      });

      await screen.findByRole('list', { name: 'Suggested field values' });
      expect(servicesRow().textContent).toBe('Services+ Consulting + HostingAcceptEditReject');
      expect(servicesRow().querySelector('del')).toBeNull();
      expect(screen.getByRole('button', { name: 'Accept' }).title).toBe('Add');
      expectThemeColoursOnly();
    },
  );

  it.each(['light', 'dark'])(
    'opens a picker of several of the field’s own options on Edit, the suggested ones ticked and picked ones kept, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({ answer: answerWith(services(listOf(consulting.id), listOf(support.id))) });

      fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));

      const picker = within(servicesRow()).getByRole('group', { name: 'Services' });
      const boxes = within(picker).getAllByRole<HTMLInputElement>('checkbox');
      expect(boxes.map((box) => box.labels?.[0]?.textContent)).toEqual([
        'Consulting',
        'Hosting',
        'Support',
      ]);
      expect(boxes.map(({ checked, disabled }) => ({ checked, disabled }))).toEqual([
        { checked: true, disabled: false },
        { checked: false, disabled: false },
        { checked: true, disabled: true },
      ]);
      expect(within(servicesRow()).queryByRole('textbox')).toBeNull();

      fireEvent.click(boxes[0] as HTMLInputElement);
      expect(screen.getByRole('button', { name: 'Accept' })).toHaveProperty('disabled', true);
      expectThemeColoursOnly();
    },
  );

  it('shows accepted options as pills with a tick, and rejected ones struck through', async () => {
    drawn({
      answer: answerWith(
        services(listOf(consulting.id, hosting.id), null, {
          state: 'accepted',
          decidedAt: ago(3),
          decidedBy: { you: true, name: 'Ali Khan' },
        }),
        services(listOf(support.id), null, {
          name: 'Extras',
          state: 'rejected',
          decidedAt: ago(3),
          decidedBy: { you: false, name: 'Sara' },
        }),
      ),
    });

    await screen.findByRole('list', { name: 'Suggested field values' });
    expect(within(servicesRow()).getByRole('img', { name: 'Accepted' })).toBeDefined();
    expect(pillColourOf('Hosting')).toContain('var(--tag-blue)');
    const extras = screen.getByRole('listitem', { name: 'Extras' });
    expect(within(extras).getByText('Support').closest('del')).not.toBeNull();
  });

  it('shows HTML in an option name as text, running nothing', async () => {
    const html = { id: crypto.randomUUID(), name: '<img src=x onerror="alert(1)">', color: 'blue' };
    drawn({ answer: answerWith(services(listOf(html.id), null, { options: [html, hosting] })) });

    await screen.findByRole('list', { name: 'Suggested field values' });
    expect(within(servicesRow()).getByText(html.name)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(within(servicesRow()).getByRole('checkbox', { name: html.name })).toBeDefined();
    expect(document.body.querySelector('img[src="x"]')).toBeNull();
  });
});

let fake: FakeAiServer;

/**
 * AI on the fake suggesting Consulting and Hosting for Services, a multi-select field of
 * Consulting, Hosting and Support, on the invoice, which `before` may then change (an option
 * picked by hand, say), and the section drawn for Ali, a Member.
 */
async function drawnForAli(
  before?: (
    pick: (optionId: string) => Promise<void>,
    options: Record<string, string>,
    fieldId: string,
  ) => Promise<void>,
) {
  const ps = await startAi({ settings: fakeSettings(fake.address) });
  const field = await ps.person.fields.create({ body: { name: 'Services', type: 'multi_select' } });
  const options: Record<string, string> = {};
  for (const name of ['Consulting', 'Hosting', 'Support']) {
    const added = await ps.person.fields.createOption({ path: { id: field.id }, body: { name } });
    options[name] = added.id;
  }
  const file = new File(['%PDF-1.7'], 'invoice-1042.pdf', { type: 'application/pdf' });
  const { id } = await ps.person.documents.upload({ body: { file } });
  const pick = async (optionId: string) => {
    await ps.person.documents.addFieldOption({ path: { id, fieldId: field.id, optionId } });
  };
  ps.setText(id, 'INVOICE 1042\nConsulting and hosting');
  await ps.settle();
  await before?.(pick, options, field.id);
  const document = { id, title: 'invoice-1042', extension: 'pdf', folderId: null, tagIds: [] };
  const props = sectionProps({ env: ps, document, role: 'member', person: { name: 'Ali Khan' } });
  render(<SuggestionsSection {...props} />);
  await screen.findByRole('list', { name: 'Suggested field values' });
  return { ps, id, fieldId: field.id, options, [Symbol.asyncDispose]: () => ps.close() };
}

/** Document `id`'s options in field `fieldId`, by name, in option order. */
async function pickedOf(ps: TestEnvironment, id: string, fieldId: string) {
  const { values } = await ps.person.documents.get({ path: { id } });
  const { items } = await ps.person.fields.list();
  const field = items.find((each) => each.id === fieldId);
  const value = values.find((each) => each.fieldId === fieldId)?.value;
  const ids: readonly unknown[] = Array.isArray(value) ? value : [];
  return field !== undefined && 'options' in field
    ? field.options.filter((option) => ids.includes(option.id)).map(({ name }) => name)
    : [];
}

/** The option changes in the audit log: who made them, of what kind, and through which plugin. */
const optionEntriesOf = async (ps: TestEnvironment) =>
  (await ps.person.auditLog.list({ query: { activity: ['document.field_set'] } })).items.map(
    ({ doer, throughPlugin }) => ({ by: doer.name, kind: doer.kind, throughPlugin }),
  );

describe('Deciding multi-select values for real', slow, () => {
  beforeEach(async () => {
    fake = await startFakeAiServer();
    fake.answerWith({
      answer: {
        ...invoiceAnswer,
        fields: [{ field: 'Services', values: ['Consulting', 'Hosting'] }],
      },
    });
  });

  afterEach(async () => {
    await fake[Symbol.asyncDispose]();
  });

  it('adds only the missing options as the person who clicked, keeping the ones picked by hand', async () => {
    await using ali = await drawnForAli(async (pick, options) => {
      await pick(options['Support'] ?? '');
      await pick(options['Hosting'] ?? '');
    });
    const { ps, id, fieldId } = ali;
    await waitFor(() => {
      expect(servicesRow().textContent).toBe('Services+ ConsultingAcceptEditReject');
    });
    const before = (await optionEntriesOf(ps)).length;

    pressIn('Services', 'Accept');

    await waitFor(async () => {
      expect((await fieldsOf(ps, id))[0]?.state).toBe('accepted');
    });
    expect(await pickedOf(ps, id, fieldId)).toEqual(['Consulting', 'Hosting', 'Support']);
    const entries = await optionEntriesOf(ps);
    expect(entries).toHaveLength(before + 1);
    expect(entries.at(0)).toEqual({ by: 'Ali Khan', kind: 'person', throughPlugin: 'ai' });
  });

  it('adds the options picked with Edit, marked as edited', async () => {
    await using ali = await drawnForAli();
    const { ps, id, fieldId } = ali;

    pressIn('Services', 'Edit');
    fireEvent.click(within(servicesRow()).getByRole('checkbox', { name: 'Hosting' }));
    fireEvent.click(within(servicesRow()).getByRole('checkbox', { name: 'Support' }));
    pressIn('Services', 'Accept');

    await waitFor(async () => {
      expect((await fieldsOf(ps, id))[0]).toMatchObject({ state: 'accepted', edited: true });
    });
    expect(await pickedOf(ps, id, fieldId)).toEqual(['Consulting', 'Support']);
  });

  it('skips an option deleted meanwhile and adds the rest, not marked as edited', async () => {
    await using ali = await drawnForAli();
    const { ps, id, fieldId, options } = ali;
    await ps.person.fields.deleteOption({
      path: { id: fieldId, optionId: options['Hosting'] ?? '' },
    });

    pressIn('Services', 'Accept');

    await waitFor(async () => {
      expect((await fieldsOf(ps, id))[0]?.state).toBe('accepted');
    });
    expect((await fieldsOf(ps, id))[0]?.edited).toBe(false);
    expect(await pickedOf(ps, id, fieldId)).toEqual(['Consulting']);
  });

  it('removes the suggestion with a note when every option was deleted meanwhile, writing nothing', async () => {
    await using ali = await drawnForAli();
    const { ps, id, fieldId, options } = ali;
    for (const name of ['Consulting', 'Hosting']) {
      await ps.person.fields.deleteOption({ path: { id: fieldId, optionId: options[name] ?? '' } });
    }

    pressIn('Services', 'Accept');

    expect(
      await screen.findByText('This value couldn’t be saved, so the suggestion was removed.'),
    ).toBeDefined();
    expect(await pickedOf(ps, id, fieldId)).toEqual([]);
    expect(await fieldsOf(ps, id)).toEqual([]);
    expect(await optionEntriesOf(ps)).toEqual([]);
  });
});

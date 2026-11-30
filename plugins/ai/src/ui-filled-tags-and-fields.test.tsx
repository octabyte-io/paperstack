// @vitest-environment jsdom
// The tags and field values AI filled in itself, in the "Filled in automatically" card: drawn with
// `sectionProps()` and Testing Library, the `suggestions` call's answer set. A tag's line: the
// label "Tag", the tag as its coloured dot and name; a field's line: the field's name, the value
// in the field's own format (a number grouped, a date in the person's language, Yes or No, an
// option as its pill). Either says "Changed since" once the document no longer holds it.
import type { JsonValue } from '@octabyte-io/paperstack-plugin-sdk';
import { sectionProps } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import manifest from '../manifest.json' with { type: 'json' };
import ui from './ui.js';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset['theme'];
});

const SuggestionsSection = ui.sections.suggestions;

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** What every filled line carries. */
const line = () => ({
  id: crypto.randomUUID(),
  was: null,
  versionNumber: 1,
  filledAt: minutesAgo(4),
  changedSince: false,
  state: 'filled',
  decidedAt: null,
  decidedBy: null,
});

const acme = { ...line(), kind: 'tag', value: 'acme', tagId: crypto.randomUUID(), color: 'green' };

/** A filled line for field `name` of `type`, holding `value`. */
const fieldFill = (name: string, type: string, value: string, options?: JsonValue[]) => ({
  ...line(),
  kind: 'field',
  fieldId: crypto.randomUUID(),
  name,
  type,
  value,
  ...(options === undefined ? {} : { options }),
});

const supplier = { id: crypto.randomUUID(), name: 'Supplier', color: 'teal' };
const hosting = { id: crypto.randomUUID(), name: 'Hosting', color: 'blue' };
const support = { id: crypto.randomUUID(), name: 'Support', color: 'pink' };

/** A `suggestions` answer: OpenAI set up, its run done on upload 4 minutes ago, `filled` filled. */
const answerWith = (filled: JsonValue[]) => ({
  setUp: true,
  provider: 'OpenAI',
  versionNumber: 1,
  justAdded: false,
  noWordsYet: false,
  newerWords: false,
  now: { title: 'Acme invoice INV-2041', description: '', tagIds: [acme.tagId] },
  run: {
    state: 'done',
    reason: null,
    versionNumber: 1,
    startedHow: 'upload',
    askedBy: null,
    startedAt: minutesAgo(5),
    finishedAt: minutesAgo(4),
  },
  suggestions: [],
  tags: [],
  filled,
});

/** The section drawn with the `suggestions` call answering `answer`, for a person reading English. */
function drawn(answer: JsonValue) {
  // Drawn for a Viewer, so the lines carry no Undo (see `ui-undo-fills.test.tsx`).
  const props = sectionProps({ manifest, role: 'viewer', calls: { suggestions: { answer } } });
  render(<SuggestionsSection {...props} person={{ ...props.person, language: 'en' }} />);
}

/** The filled line named `name`. */
const filledLine = async (name: string) =>
  within(await screen.findByRole('list', { name: 'Filled in automatically' })).getByRole(
    'listitem',
    { name },
  );

describe('a filled tag', () => {
  it.each(['light', 'dark'])(
    'shows as “Tag”, its coloured dot and its name, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn(answerWith([acme]));

      const tag = await filledLine('tag acme');
      expect(tag.textContent).toBe('Tagacme');
      const dot = tag.querySelector<HTMLElement>('[data-dot]');
      expect(dot?.style.background).toBe('var(--tag-green)');
      expect(dot?.getAttribute('aria-hidden')).toBe('true');
    },
  );

  it('shows a deleted tag’s dot grey', async () => {
    drawn(answerWith([{ ...acme, color: null }]));

    const dot = (await filledLine('tag acme')).querySelector<HTMLElement>('[data-dot]');
    expect(dot?.style.background).toBe('var(--ink-3)');
  });

  it('says a tag taken off since was changed since', async () => {
    drawn(answerWith([{ ...acme, changedSince: true }]));

    expect((await filledLine('tag acme')).textContent).toContain(
      'Changed since · can’t be undone here',
    );
  });
});

describe('a filled field value', () => {
  it('shows under the field’s name in the field’s own format', async () => {
    drawn(
      answerWith([
        fieldFill('Customer', 'text', 'Acme Corporation'),
        fieldFill('Total', 'number', '4250.00'),
        fieldFill('Due date', 'date', '2026-10-20'),
        fieldFill('Paid', 'yes_no', 'false'),
        fieldFill('Kind', 'select', supplier.id, [supplier]),
        fieldFill('Services', 'multi_select', JSON.stringify([hosting.id, support.id]), [
          hosting,
          support,
        ]),
      ]),
    );

    expect((await filledLine('Customer')).textContent).toBe('CustomerAcme Corporation');
    expect((await filledLine('Total')).textContent).toBe('Total4,250.00');
    expect((await filledLine('Due date')).textContent).toBe('Due dateOct 20, 2026');
    expect((await filledLine('Paid')).textContent).toBe('PaidNo');
    expect((await filledLine('Kind')).textContent).toBe('KindSupplier');
    expect((await filledLine('Services')).textContent).toBe('ServicesHosting Support');
  });

  it('says a value changed since, naming no one', async () => {
    drawn(answerWith([{ ...fieldFill('Total', 'number', '4250.00'), changedSince: true }]));

    expect((await filledLine('Total')).textContent).toBe(
      'Total4,250.00Changed since · can’t be undone here',
    );
  });
});

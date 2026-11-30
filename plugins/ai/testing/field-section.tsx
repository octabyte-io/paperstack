// AI's own helpers for tests of the field value suggestions in its "AI suggestions" section, drawn
// with `sectionProps()`: a `suggestions` answer to draw, what the rows show, pressing their
// buttons, and what the document and its audit log hold afterwards.
import {
  sectionProps,
  type SetAnswer,
  type TestEnvironment,
} from '@octabyte-io/paperstack-plugin-sdk/testing';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect } from 'vitest';

import manifest from '../manifest.json' with { type: 'json' };
import ui from '../src/ui.js';
import { fieldsOf } from './ai.js';

export const SuggestionsSection = ui.sections.suggestions;

/** A moment `minutes` ago, as the call answers moments. */
export const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/**
 * A field value suggestion as the call answers it: for a text field and waiting, unless `changes`
 * say otherwise (its type, or decided).
 */
export const fieldAnswer = (
  name: string,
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
  name,
  type: 'text',
  value,
  now,
  edited: false,
  ...changes,
});

/** A `suggestions` answer of a done run with only `fields`. */
export const answerWith = (...fields: ReturnType<typeof fieldAnswer>[]) => ({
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

/** The section drawn for a person of `role`, the `suggestions` call answering `answer`. */
export function drawn(answer: SetAnswer, role: 'member' | 'viewer' = 'member') {
  render(
    <SuggestionsSection {...sectionProps({ manifest, role, calls: { suggestions: answer } })} />,
  );
}

/** Each field row's name and text, in order. */
export const rowTexts = () =>
  within(screen.getByRole('list', { name: 'Suggested field values' }))
    .getAllByRole('listitem')
    .map((item) => item.textContent);

export const themes = ['light', 'dark'];

/** Expects every colour drawn inline to follow the page's theme, an option's tag colour mixed in. */
export function expectThemeColoursOnly() {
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

/** Presses `button` in the row of field `name`. */
export const pressIn = (name: string, button: string) => {
  const row = screen.getByRole('listitem', { name });
  fireEvent.click(within(row).getByRole('button', { name: button }));
};

/** Document `id`'s value in field `fieldId`, if any. */
export const valueOf = async (ps: TestEnvironment, id: string, fieldId: string) =>
  (await ps.person.documents.get({ path: { id } })).values.find((each) => each.fieldId === fieldId)
    ?.value;

/** The value changes in the audit log: who made them, of what kind, and through which plugin. */
export const valueEntriesOf = async (ps: TestEnvironment) =>
  (
    await ps.person.auditLog.list({
      query: { activity: ['document.field_set', 'document.field_cleared'] },
    })
  ).items.map(({ doer, throughPlugin }) => ({ by: doer.name, kind: doer.kind, throughPlugin }));

/** The state of each field suggestion of document `id`, by field name. */
export const fieldStatesOf = async (ps: TestEnvironment, id: string) =>
  Object.fromEntries((await fieldsOf(ps, id)).map(({ name, state }) => [name, state]));

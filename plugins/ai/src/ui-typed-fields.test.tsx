// @vitest-environment jsdom
// Number, date, link and yes/no field value suggestions in AI's "AI suggestions" section: shown the
// way the field shows them on the document page, in light and dark mode, with each type's own input
// on Edit; and run for real on the test environment against the fake AI server, where Accept writes
// each type's value as the person who clicked and Edit is checked by the field's own rule first.
import { sectionProps } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import manifest from '../manifest.json' with { type: 'json' };
import { fakeSettings, fieldsOf, invoiceAnswer, slow, startAi } from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';
import {
  answerWith,
  drawn,
  expectThemeColoursOnly,
  fieldAnswer,
  fieldStatesOf,
  pressIn,
  rowTexts,
  SuggestionsSection,
  themes,
  valueEntriesOf,
  valueOf,
} from '../testing/field-section.js';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset['theme'];
});

let fake: FakeAiServer;

describe('Number, date, link and yes/no suggestions in the section', () => {
  /** A suggestion for field `name` of `type`, beside `now`. */
  const typed = (type: string, name: string, value: string, now: string | null = null) =>
    fieldAnswer(name, value, now, { type });

  it.each(themes)(
    'shows each as the Fields card does: a number grouped, a date in the person’s language, Yes or No, a link, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({
        answer: answerWith(
          typed('number', 'Total', '4250.00', '4250'),
          typed('date', 'Due Date', '2026-10-20', '2026-10-01'),
          typed('yes_no', 'Paid', 'false', 'true'),
          typed('yes_no', 'Signed', 'true'),
          typed('link', 'Portal', 'https://acme.com/portal'),
        ),
      });

      await screen.findByRole('list', { name: 'Suggested field values' });
      expect(rowTexts()).toEqual([
        'Total4,250 → 4,250.00AcceptEditReject',
        'Due DateOct 1, 2026 → Oct 20, 2026AcceptEditReject',
        'PaidYes → NoAcceptEditReject',
        'SignedYesAcceptEditReject',
        'Portalhttps://acme.com/portalAcceptEditReject',
      ]);
      const portal = within(screen.getByRole('listitem', { name: 'Portal' })).getByRole('link');
      expect(portal.getAttribute('href')).toBe('https://acme.com/portal');
      expect(portal.getAttribute('target')).toBe('_blank');
      expect(portal.getAttribute('rel')).toBe('noopener noreferrer');
      expectThemeColoursOnly();
    },
  );

  it('shows a date in the person’s own language', async () => {
    render(
      <SuggestionsSection
        {...sectionProps({
          manifest,
          person: { language: 'de-DE' },
          calls: { suggestions: { answer: answerWith(typed('date', 'Due Date', '2026-10-20')) } },
        })}
      />,
    );

    await screen.findByRole('list', { name: 'Suggested field values' });
    expect(rowTexts()).toEqual(['Due Date20.10.2026AcceptEditReject']);
  });

  it('draws a link as text only, running nothing, and one that isn’t a web address as plain text', async () => {
    drawn({
      answer: answerWith(
        typed('link', 'Portal', 'https://acme.com/"><b>x</b>'),
        typed('link', 'Old', 'javascript:alert(1)'),
      ),
    });

    await screen.findByRole('list', { name: 'Suggested field values' });
    expect(screen.getByText('https://acme.com/"><b>x</b>').tagName).toBe('A');
    expect(screen.getByText('javascript:alert(1)').tagName).not.toBe('A');
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(document.body.querySelector('b')).toBeNull();
  });

  it.each(themes)(
    'opens each type’s own input holding the suggestion on Edit, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({
        answer: answerWith(
          typed('number', 'Total', '4250.00'),
          typed('date', 'Due Date', '2026-10-20'),
          typed('link', 'Portal', 'https://acme.com'),
          typed('yes_no', 'Paid', 'false'),
        ),
      });
      await screen.findByRole('list', { name: 'Suggested field values' });
      for (const name of ['Total', 'Due Date', 'Portal', 'Paid']) pressIn(name, 'Edit');

      const total = screen.getByRole('textbox', { name: 'Total' });
      expect([total.getAttribute('inputmode'), (total as HTMLInputElement).value]).toEqual([
        'decimal',
        '4250.00',
      ]);
      const due = screen.getByLabelText('Due Date', { selector: 'input' });
      expect([due.getAttribute('type'), (due as HTMLInputElement).value]).toEqual([
        'date',
        '2026-10-20',
      ]);
      const portal = screen.getByRole('textbox', { name: 'Portal' });
      expect([portal.getAttribute('type'), (portal as HTMLInputElement).value]).toEqual([
        'url',
        'https://acme.com',
      ]);
      const paid = screen.getByRole('radiogroup', { name: 'Paid' });
      expect(within(paid).getByRole('radio', { name: 'No' })).toHaveProperty('checked', true);
      expect(within(paid).getByRole('radio', { name: 'Yes' })).toHaveProperty('checked', false);
      expectThemeColoursOnly();
    },
  );
});

/**
 * AI on the fake suggesting a Total, a Due Date, a Portal link and Paid for the invoice, and the
 * section drawn for Ali, a Member; answers the fields' ids by name.
 */
async function typedForAli() {
  const ps = await startAi({ settings: fakeSettings(fake.address) });
  const make = async (name: string, type: 'number' | 'date' | 'link' | 'yes_no') =>
    [name, (await ps.person.fields.create({ body: { name, type } })).id] as const;
  const ids = Object.fromEntries([
    await make('Total', 'number'),
    await make('Due Date', 'date'),
    await make('Portal', 'link'),
    await make('Paid', 'yes_no'),
  ]);
  const file = new File(['%PDF-1.7'], 'invoice-1042.pdf', { type: 'application/pdf' });
  const { id } = await ps.person.documents.upload({ body: { file } });
  ps.setText(id, 'INVOICE 1042\nTotal 4,250.00\nDue 2026-10-20\nPaid: no');
  await ps.settle();
  const document = { id, title: 'invoice-1042', extension: 'pdf', folderId: null, tagIds: [] };
  render(<SuggestionsSection {...sectionProps({ env: ps, document, role: 'member' })} />);
  await screen.findByRole('list', { name: 'Suggested field values' });
  return { ps, id, ids, [Symbol.asyncDispose]: () => ps.close() };
}

/**
 * Waits until the row of field `name` shows it accepted: the section is no longer busy, so the
 * next button pressed is taken (it may take a while on a busy computer).
 */
const shownAccepted = (name: string) =>
  waitFor(
    () => {
      expect(screen.getByRole('listitem', { name }).textContent).toMatch(/Accepted by you/u);
    },
    { timeout: 10_000 },
  );

/** The message under the input `input` refusing its value. */
const messageUnder = (input: HTMLElement) =>
  document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent;

describe('Deciding number, date, link and yes/no values for real', slow, () => {
  beforeEach(async () => {
    fake = await startFakeAiServer();
    fake.answerWith({
      answer: {
        ...invoiceAnswer,
        fields: [
          { field: 'Total', values: ['4250.00'] },
          { field: 'Due Date', values: ['2026-10-20'] },
          { field: 'Portal', values: ['acme.com'] },
          { field: 'Paid', values: ['false'] },
        ],
      },
    });
  });

  afterEach(async () => {
    await fake[Symbol.asyncDispose]();
  });

  it('writes each type’s value as the person, and the document holds it', async () => {
    await using ali = await typedForAli();
    const { ps, id, ids } = ali;

    for (const name of ['Total', 'Due Date', 'Portal', 'Paid']) {
      pressIn(name, 'Accept');
      await shownAccepted(name);
    }
    expect(Object.values(await fieldStatesOf(ps, id))).toEqual([
      'accepted',
      'accepted',
      'accepted',
      'accepted',
    ]);

    const values = await Promise.all(
      ['Total', 'Due Date', 'Portal', 'Paid'].map((name) => valueOf(ps, id, ids[name] ?? '')),
    );
    expect(values).toEqual(['4250.00', '2026-10-20', 'https://acme.com', false]);
    expect((await valueEntriesOf(ps)).map(({ kind }) => kind)).toEqual([
      'person',
      'person',
      'person',
      'person',
    ]);
    expect((await fieldsOf(ps, id)).map(({ edited }) => edited)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it('checks an edited number and link by their rules, saying why under the input', async () => {
    await using ali = await typedForAli();
    const { ps, id, ids } = ali;

    pressIn('Total', 'Edit');
    const total = screen.getByRole('textbox', { name: 'Total' });
    fireEvent.change(total, { target: { value: '4,250' } });
    pressIn('Total', 'Accept');
    await waitFor(() => {
      expect(total.getAttribute('aria-invalid')).toBe('true');
    });
    expect(messageUnder(total)).toBe('Must be a number.');

    pressIn('Portal', 'Edit');
    const portal = screen.getByRole('textbox', { name: 'Portal' });
    fireEvent.change(portal, { target: { value: 'not a link' } });
    pressIn('Portal', 'Accept');
    await waitFor(() => {
      expect(portal.getAttribute('aria-invalid')).toBe('true');
    });
    expect(messageUnder(portal)).toMatch(/\S/u);
    expect(await valueOf(ps, id, ids['Total'] ?? '')).toBeUndefined();
    expect(await valueOf(ps, id, ids['Portal'] ?? '')).toBeUndefined();
  });

  it('writes an edited date and yes/no, marked edited before accepting', async () => {
    await using ali = await typedForAli();
    const { ps, id, ids } = ali;

    pressIn('Due Date', 'Edit');
    fireEvent.change(screen.getByLabelText('Due Date', { selector: 'input' }), {
      target: { value: '2026-10-21' },
    });
    pressIn('Due Date', 'Accept');
    await shownAccepted('Due Date');

    pressIn('Paid', 'Edit');
    const paid = screen.getByRole('radiogroup', { name: 'Paid' });
    fireEvent.click(within(paid).getByRole('radio', { name: 'Yes' }));
    pressIn('Paid', 'Accept');
    await shownAccepted('Paid');

    expect(await valueOf(ps, id, ids['Due Date'] ?? '')).toBe('2026-10-21');
    expect(await valueOf(ps, id, ids['Paid'] ?? '')).toBe(true);
    const accepted = (await fieldsOf(ps, id)).filter(({ state }) => state === 'accepted');
    expect(accepted.map(({ name, value, edited }) => ({ name, value, edited }))).toEqual([
      { name: 'Due Date', value: '2026-10-21', edited: true },
      { name: 'Paid', value: 'true', edited: true },
    ]);
    await waitFor(() => {
      expect(screen.getByRole('listitem', { name: 'Paid' }).textContent).toMatch(/^Paid.*Yes/u);
    });
  });
});

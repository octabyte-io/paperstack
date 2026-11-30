// @vitest-environment jsdom
// Date and time value suggestions in AI's "AI suggestions" section, the browser in Berlin: with the
// `suggestions` call's answer set, a moment shown in the person's language in light and dark mode,
// a zone-less moment followed by "(your time)", and Edit opening a date and time picker holding it
// on the person's own clock; and run for real on the test environment against the fake AI server,
// where Accept saves a zone-less moment in the browser's time zone and a zoned one as given, and
// an edited moment is checked by the field's rule first, its message under the picker.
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

// The browser's time zone, in which a zone-less moment is shown, picked and saved.
process.env.TZ = 'Europe/Berlin';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset['theme'];
});

/** A date and time field's suggestion `value` as the call answers it, waiting. */
const moment = (name: string, value: string, now: string | null = null) => ({
  id: crypto.randomUUID(),
  state: 'suggested',
  versionNumber: 1,
  decidedAt: null,
  decidedBy: null,
  fieldId: crypto.randomUUID(),
  name,
  type: 'date_time',
  value,
  now,
  edited: false,
});

/** A `suggestions` answer of a done run with only `fields`. */
const answerWith = (...fields: ReturnType<typeof moment>[]) => ({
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

/** The section drawn for a Member reading British English, the `suggestions` call answering `answer`. */
function drawn(answer: SetAnswer) {
  const props = sectionProps({
    manifest,
    calls: { suggestions: answer },
    person: { language: 'en-GB' },
  });
  render(<SuggestionsSection {...props} />);
}

/** Expects every colour drawn inline to follow the page's theme. */
function expectThemeColoursOnly() {
  for (const element of document.body.querySelectorAll<HTMLElement>('[style]')) {
    for (const name of ['color', 'background', 'background-color', 'border-color']) {
      const colour = element.style.getPropertyValue(name);
      if (colour === '') continue;
      expect(colour).toMatch(/^var\(--[\w-]+\)$|^transparent$/u);
    }
  }
}

/** The row of field `name`. */
const rowOf = (name: string) => screen.getByRole('listitem', { name });

/** The date and time picker in the row of field `name`. */
const pickerIn = (name: string) => within(rowOf(name)).getByLabelText<HTMLInputElement>(name);

describe('Date and time value suggestions in the “AI suggestions” section', () => {
  it.each(['light', 'dark'])(
    'shows moments in the person’s language, a zone-less one as their own time, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({
        answer: answerWith(
          moment('Signed At', '2026-03-12T09:30'),
          moment('Paid At', '2026-03-14T14:05:00.000Z', '2026-03-13T08:00:00.000Z'),
        ),
      });

      await screen.findByRole('list', { name: 'Suggested field values' });
      expect(rowOf('Signed At').textContent).toBe(
        'Signed At12 Mar 2026, 09:30 (your time)AcceptEditReject',
      );
      expect(rowOf('Paid At').textContent).toBe(
        'Paid At13 Mar 2026, 09:00 → 14 Mar 2026, 15:05AcceptEditReject',
      );
      expect(within(rowOf('Paid At')).getByText('13 Mar 2026, 09:00').tagName).toBe('DEL');
      expectThemeColoursOnly();
    },
  );

  it.each(['light', 'dark'])(
    'opens a date and time picker on Edit holding the moment on the person’s own clock, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({
        answer: answerWith(
          moment('Signed At', '2026-03-12T09:30'),
          moment('Paid At', '2026-03-14T14:05:00.000Z'),
        ),
      });
      await screen.findByRole('list', { name: 'Suggested field values' });

      for (const name of ['Signed At', 'Paid At']) {
        fireEvent.click(within(rowOf(name)).getByRole('button', { name: 'Edit' }));
      }

      expect(pickerIn('Signed At').type).toBe('datetime-local');
      expect(pickerIn('Signed At').value).toBe('2026-03-12T09:30');
      expect(pickerIn('Paid At').value).toBe('2026-03-14T15:05');
      expectThemeColoursOnly();
    },
  );
});

let fake: FakeAiServer;

/**
 * AI on the fake suggesting 09:30 on 12 March 2026 with no zone for Signed At and 09:30 CET for
 * Sent At, both date and time fields, and the section drawn for Ali, a Member.
 */
async function drawnForAli() {
  const ps = await startAi({ settings: fakeSettings(fake.address) });
  const create = (name: string) => ps.person.fields.create({ body: { name, type: 'date_time' } });
  const signed = await create('Signed At');
  const sent = await create('Sent At');
  const file = new File(['%PDF-1.7'], 'invoice-1042.pdf', { type: 'application/pdf' });
  const { id } = await ps.person.documents.upload({ body: { file } });
  ps.setText(id, 'INVOICE 1042\nSigned 12 March 2026, 09:30\nSent 12 March 2026, 09:30 CET');
  await ps.settle();
  const document = { id, title: 'invoice-1042', extension: 'pdf', folderId: null, tagIds: [] };
  const props = sectionProps({ env: ps, document, role: 'member', person: { name: 'Ali Khan' } });
  render(<SuggestionsSection {...props} />);
  await screen.findByRole('list', { name: 'Suggested field values' });
  return { ps, id, signedId: signed.id, sentId: sent.id, [Symbol.asyncDispose]: () => ps.close() };
}

/** The field suggestion of document `id` for field `name`. */
const suggestionOf = async (ps: TestEnvironment, id: string, name: string) =>
  (await fieldsOf(ps, id)).find((each) => each.name === name);

describe('Deciding date and time values for real', slow, () => {
  beforeEach(async () => {
    fake = await startFakeAiServer();
    fake.answerWith({
      answer: {
        ...invoiceAnswer,
        fields: [
          { field: 'Signed At', values: ['2026-03-12T09:30'] },
          { field: 'Sent At', values: ['2026-03-12T09:30+01:00'] },
        ],
      },
    });
  });

  afterEach(async () => {
    await fake[Symbol.asyncDispose]();
  });

  it('saves a zone-less moment in the browser’s time zone, and a zoned one as given', async () => {
    await using ali = await drawnForAli();
    const { ps, id, signedId, sentId } = ali;
    expect(rowOf('Signed At').textContent).toMatch(/9:30 AM \(your time\)/u);

    pressIn('Signed At', 'Accept');
    await waitFor(async () => {
      expect((await suggestionOf(ps, id, 'Signed At'))?.state).toBe('accepted');
    });
    // The next Accept waits until the section shows the first one done.
    await waitFor(() => {
      expect(rowOf('Signed At').textContent).toMatch(/Accepted by you/u);
    });
    pressIn('Sent At', 'Accept');
    await waitFor(async () => {
      expect((await suggestionOf(ps, id, 'Sent At'))?.state).toBe('accepted');
    });

    expect(await valueOf(ps, id, signedId)).toBe('2026-03-12T08:30:00.000Z');
    expect(await valueOf(ps, id, sentId)).toBe('2026-03-12T08:30:00.000Z');
    expect(await suggestionOf(ps, id, 'Signed At')).toMatchObject({
      value: '2026-03-12T08:30:00.000Z',
      edited: false,
    });
  });

  it('checks an edited moment by the field’s rule, saying why under the picker, and marks one accepted as edited', async () => {
    await using ali = await drawnForAli();
    const { ps, id, signedId } = ali;

    pressIn('Signed At', 'Edit');
    const picker = pickerIn('Signed At');
    fireEvent.change(picker, { target: { value: '0999-03-12T09:30' } });
    pressIn('Signed At', 'Accept');

    await waitFor(() => {
      expect(picker.getAttribute('aria-invalid')).toBe('true');
    });
    const message = document.getElementById(picker.getAttribute('aria-describedby') ?? '');
    expect(message?.textContent).toBe('Enter a year from 1000 to 9999.');
    expect(await valueOf(ps, id, signedId)).toBeUndefined();

    fireEvent.change(picker, { target: { value: '2026-03-12T10:15' } });
    pressIn('Signed At', 'Accept');

    await waitFor(async () => {
      expect(await suggestionOf(ps, id, 'Signed At')).toMatchObject({
        state: 'accepted',
        value: '2026-03-12T09:15:00.000Z',
        edited: true,
      });
    });
    expect(await valueOf(ps, id, signedId)).toBe('2026-03-12T09:15:00.000Z');
  });
});

// AI's value suggestions for date and time fields, on the SDK's test environment against the fake
// AI server: a date and time field goes in the same one request, in field order, with its form; an
// answer with a zone is kept as that moment, one with no zone as a zone-less moment (its form
// checked by PaperStack's own rule with `Z` added), and a date with no time or anything malformed
// is dropped, leaving nothing; and a zone-less moment counts as used only in the zone of the
// person looking.
import type { TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  fakeSettings,
  fieldsOf,
  invoiceAnswer,
  newVersion,
  slow,
  startAi,
  upload,
} from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';

let fake: FakeAiServer;
/** The test environments a test started, closed after it. */
let open: TestEnvironment[] = [];

beforeEach(async () => {
  fake = await startFakeAiServer();
  fake.answerWith({ answer: { ...invoiceAnswer, fields: [] } });
});

afterEach(async () => {
  await Promise.all(open.map((ps) => ps.close()));
  open = [];
  await fake[Symbol.asyncDispose]();
});

/** AI started on the fake, closed after the test. */
async function started() {
  const ps = await startAi({ settings: fakeSettings(fake.address) });
  open.push(ps);
  return ps;
}

/** Makes field `name` of `type` as the Owner; answers its id. */
async function field(ps: TestEnvironment, name: string, type: 'text' | 'date_time' = 'date_time') {
  const { id } = await ps.person.fields.create({ body: { name, type } });
  return id;
}

/** Uploads "invoice-1042.pdf" and lets AI suggest for it. */
async function uploadRead(ps: TestEnvironment) {
  const id = await upload(ps, 'invoice-1042.pdf');
  ps.setText(id, 'INVOICE 1042\nSigned 12 March 2026 at 09:30');
  await ps.settle();
  return id;
}

/** The fake answering the invoice with `fields`. */
const answerFields = (fields: readonly { field: string; values: readonly string[] }[]) => {
  fake.answerWith({ answer: { ...invoiceAnswer, fields } });
};

/** The field lines of the instructions sent last: each a field's name in quotes, then its form. */
function sentFieldLines() {
  const body = fake.received.at(-1)?.body ?? '{}';
  const parsed = JSON.parse(body) as { messages: { content: string }[] };
  return (parsed.messages[0]?.content ?? '').split('\n').filter((line) => line.startsWith('"'));
}

/** `name: value` of each field suggestion of document `id`, as the Owner is answered them. */
const shown = async (ps: TestEnvironment, id: string) =>
  (await fieldsOf(ps, id)).map(({ name, value }) => `${name}: ${value}`);

/** The field suggestions of document `id`, as asked by someone looking from `timeZone`. */
async function fieldsLookingFrom(ps: TestEnvironment, id: string, timeZone: string) {
  const answer = (await ps.plugin.call('suggestions', {
    documentId: id,
    input: { timeZone },
    as: ps.person,
  })) as unknown as { fields: { name: string; state: string }[] };
  return answer.fields.map(({ name, state }) => ({ name, state }));
}

describe('The date and time fields AI sends', slow, () => {
  it('sends a date and time field in field order with its form, a zone only when the document states one', async () => {
    const ps = await started();
    await field(ps, 'Invoice Number', 'text');
    await field(ps, 'Signed At');
    await uploadRead(ps);

    expect(sentFieldLines()).toEqual([
      '"Invoice Number" (text: one line, at most 255 characters)',
      '"Signed At" (date and time: YYYY-MM-DDTHH:MM, then the zone the document states, such as Z or +01:00, or no zone when it states none; only when the text gives both the date and the time)',
    ]);
  });
});

describe('The date and time values AI keeps', slow, () => {
  it('keeps a zoned answer as that moment and a zone-less one as a zone-less moment', async () => {
    const ps = await started();
    await field(ps, 'Signed At');
    await field(ps, 'Sent At');
    await field(ps, 'Paid At');
    answerFields([
      { field: 'Signed At', values: ['2026-03-12T09:30+01:00'] },
      { field: 'Sent At', values: [' 2026-03-12T09:30 '] },
      { field: 'Paid At', values: ['2026-03-14T16:05Z'] },
    ]);
    const id = await uploadRead(ps);

    expect(await shown(ps, id)).toEqual([
      'Signed At: 2026-03-12T08:30:00.000Z',
      'Sent At: 2026-03-12T09:30',
      'Paid At: 2026-03-14T16:05:00.000Z',
    ]);
  });

  it('drops a date with no time and every malformed answer, keeping nothing, so the field goes again', async () => {
    const ps = await started();
    for (const name of ['Date only', 'Spaced', 'Day first', 'Late', 'Seconds', 'Two', 'Leap']) {
      await field(ps, name);
    }
    answerFields([
      { field: 'Date only', values: ['2026-03-12'] },
      { field: 'Spaced', values: ['2026-03-12 09:30'] },
      { field: 'Day first', values: ['12/03/2026 09:30'] },
      { field: 'Late', values: ['2026-03-12T25:00'] },
      { field: 'Seconds', values: ['2026-03-12T09:30:15'] },
      { field: 'Two', values: ['2026-03-12T09:30', '2026-03-13T09:30'] },
      { field: 'Leap', values: ['2026-02-29T09:30+01:00'] },
    ]);
    const id = await uploadRead(ps);

    expect(await fieldsOf(ps, id)).toEqual([]);
    answerFields([]);
    await newVersion(ps, id, 'invoice-1042-v2.pdf');
    ps.setText(id, 'INVOICE 1042, corrected');
    await ps.settle();
    expect(sentFieldLines()).toHaveLength(7);
  });
});

describe('Date and time value suggestions counted as used', slow, () => {
  it('counts a zoned suggestion as used once the document holds the same moment', async () => {
    const ps = await started();
    const signed = await field(ps, 'Signed At');
    answerFields([{ field: 'Signed At', values: ['2026-03-12T09:30+01:00'] }]);
    const id = await uploadRead(ps);

    await ps.person.documents.setFieldValue({
      path: { id, fieldId: signed },
      body: { value: '2026-03-12T05:30-03:00' },
    });

    expect(await fieldsOf(ps, id)).toEqual([]);
  });

  it('compares a zone-less moment in the zone of the person looking', async () => {
    const ps = await started();
    const signed = await field(ps, 'Signed At');
    answerFields([{ field: 'Signed At', values: ['2026-03-12T09:30'] }]);
    const id = await uploadRead(ps);

    // 09:30 in Berlin, 03:30 in New York.
    await ps.person.documents.setFieldValue({
      path: { id, fieldId: signed },
      body: { value: '2026-03-12T08:30Z' },
    });

    expect(await fieldsOf(ps, id)).toEqual([expect.objectContaining({ state: 'suggested' })]);
    expect(await fieldsLookingFrom(ps, id, 'America/New_York')).toEqual([
      { name: 'Signed At', state: 'suggested' },
    ]);
    expect(await fieldsLookingFrom(ps, id, 'Europe/Berlin')).toEqual([]);
  });

  it('records a zone-less moment accepted in the person’s zone as not edited, another moment as edited', async () => {
    const ps = await started();
    await field(ps, 'Signed At');
    await field(ps, 'Sent At');
    answerFields([
      { field: 'Signed At', values: ['2026-03-12T09:30'] },
      { field: 'Sent At', values: ['2026-03-12T09:30'] },
    ]);
    const id = await uploadRead(ps);
    const [signed, sent] = await fieldsOf(ps, id);

    await ps.plugin.call('decide', {
      documentId: id,
      input: {
        accept: [
          { id: signed?.id ?? '', value: '2026-03-12T08:30:00.000Z' },
          { id: sent?.id ?? '', value: '2026-03-12T09:30:00.000Z' },
        ],
        timeZone: 'Europe/Berlin',
      },
      as: ps.person,
    });

    expect((await fieldsOf(ps, id)).map(({ name, edited }) => ({ name, edited }))).toEqual([
      { name: 'Signed At', edited: false },
      { name: 'Sent At', edited: true },
    ]);
  });

  it('refuses a looker’s time zone that is no time zone', async () => {
    const ps = await started();
    await field(ps, 'Signed At');
    answerFields([{ field: 'Signed At', values: ['2026-03-12T09:30'] }]);
    const id = await uploadRead(ps);

    const refused = await ps.plugin
      .call('suggestions', { documentId: id, input: { timeZone: 'Mars/Olympus' }, as: ps.person })
      .catch((error: unknown) => error);

    expect((refused as { detail: string }).detail).toBe(
      'Send the time zone of the person looking, such as Europe/Berlin.',
    );
  });
});

// Fields in `pnpm smoke` (scripts/smoke.ts), over HTTP through the web port: a number field made, the
// exact decimal "1234.50" set on a document and answered back unchanged (not 1234.5), refused to a
// Viewer, and still exactly "1234.50" after the api restart. The documents list filtered by that
// field (`between:1000,2000`) lists the document for the Owner and the Viewer, also after the
// restart, and an unknown field id is answered `404 field_not_found`. A user field is made, set to
// the Viewer on the same document and read back, refused to the Viewer, and still there after the
// restart. A date field is made and the plain day "2026-03-12" set on the same document, answered
// back exactly so (no time, no shift), a date and time field set to "2026-03-12T10:30+01:00",
// answered back as exactly "2026-03-12T09:30:00.000Z", a link field set to the bare "acme.com",
// answered back as exactly "https://acme.com", and a yes/no field answered `false`, read back as exactly `false` (a
// kept answer, not "not set"), all also after the restart. A multi-select field is made with the
// options A and B; ticking B then A on the document answers [A, B] (the options' order, not the
// order ticked), the Viewer's tick is refused, and it is still [A, B] after the restart.
import { randomUUID } from 'node:crypto';
import { expectEqual, get, post, put, step } from './smoke-http.ts';

/** A field's value on a document, as the api answers it. */
interface FieldValue {
  fieldId: string;
  value: unknown;
}

/** A number field's value on a document, as the api answers it. */
export interface NumberValue extends FieldValue {
  value: string;
}

/** The exact decimal the smoke sets, with a trailing zero that must survive. */
const amount = '1234.50';

/**
 * Makes the number field "Smoke amount" as the owner, sets `1234.50` on document `documentId` and
 * checks it comes back exactly so, checks the Viewer may not set it, and answers the value.
 */
export async function fillNumberField(
  ownerCookie: string,
  viewerCookie: string,
  documentId: string,
): Promise<NumberValue> {
  let fieldId = '';
  // Sent once: trying again would answer 409 (the name is taken).
  await step(
    'POST /api/v1/fields makes a number field and answers 201',
    async () => {
      const made = await post(
        '/api/v1/fields',
        { name: 'Smoke amount', type: 'number' },
        ownerCookie,
      );
      expectEqual(made.status, 201, 'POST /api/v1/fields status');
      const field = JSON.parse(made.body) as { id: string; name: string; type: string };
      fieldId = field.id;
      expectEqual(
        { name: field.name, type: field.type },
        { name: 'Smoke amount', type: 'number' },
        'field',
      );
    },
    0,
  );
  const value = { fieldId, value: amount };
  await step(`PUT /api/v1/documents/{id}/fields/{fieldId} sets exactly "${amount}"`, async () => {
    const set = await put(`/api/v1/documents/${documentId}/fields/${fieldId}`, ownerCookie, {
      value: amount,
    });
    expectEqual(set.status, 200, 'PUT /api/v1/documents/{id}/fields/{fieldId} status');
    expectEqual((JSON.parse(set.body) as { values?: unknown }).values, [value], 'document values');
  });
  await step(`GET /api/v1/documents/{id} answers exactly "${amount}"`, () =>
    hasValue(ownerCookie, documentId, value),
  );
  await step("the Viewer's value is refused with 403 not_allowed", () =>
    isRefused(`/api/v1/documents/${documentId}/fields/${fieldId}`, viewerCookie, '1'),
  );
  await step('GET /api/v1/documents?field=<amount>:between:1000,2000 lists the document', () =>
    amountFilterFinds(ownerCookie, documentId, value),
  );
  await step("the Viewer's filtered list answers 200 with the document", () =>
    amountFilterFinds(viewerCookie, documentId, value),
  );
  await step(
    'GET /api/v1/documents?field= answers 404 field_not_found for an unknown field',
    async () => {
      const unknown = randomUUID();
      const answer = await get(`/api/v1/documents?field=${unknown}:filled`, ownerCookie);
      expectEqual(answer.status, 404, 'GET /api/v1/documents?field= status');
      const { code, fieldIds } = JSON.parse(answer.body) as { code?: unknown; fieldIds?: unknown };
      expectEqual({ code, fieldIds }, { code: 'field_not_found', fieldIds: [unknown] }, 'problem');
    },
  );
  return value;
}

/**
 * Checks that the documents list filtered by `value`'s field `between:1000,2000` answers 200 with
 * document `documentId` (the only document with a value for it).
 */
async function amountFilterFinds(
  cookie: string,
  documentId: string,
  value: NumberValue,
): Promise<void> {
  const answer = await get(
    `/api/v1/documents?field=${encodeURIComponent(`${value.fieldId}:between:1000,2000`)}`,
    cookie,
  );
  expectEqual(answer.status, 200, 'GET /api/v1/documents?field= status');
  const page = JSON.parse(answer.body) as { items: { id: string }[] };
  expectEqual(
    page.items.map((item) => item.id),
    [documentId],
    'filtered document ids',
  );
}

/**
 * After the api restart: document `documentId` (the 20 MB file) still has exactly `value`, and the
 * amount filter still lists it.
 */
async function amountIsKept(cookie: string, documentId: string, value: NumberValue): Promise<void> {
  await step(`the 20 MB file still has exactly "${amount}" after the api restarts`, () =>
    hasValue(cookie, documentId, value),
  );
  await step('the amount filter still lists the 20 MB file after the api restarts', () =>
    amountFilterFinds(cookie, documentId, value),
  );
}

/**
 * Makes the user field "Smoke reviewer" as the owner, sets it to the Viewer on document
 * `documentId` and checks the document reads it back, checks the Viewer may not set it, and answers
 * the value.
 */
export async function fillUserField(
  ownerCookie: string,
  viewerCookie: string,
  documentId: string,
): Promise<FieldValue> {
  let fieldId = '';
  // Sent once: trying again would answer 409 (the name is taken).
  await step(
    'POST /api/v1/fields makes a user field and answers 201',
    async () => {
      const made = await post(
        '/api/v1/fields',
        { name: 'Smoke reviewer', type: 'user' },
        ownerCookie,
      );
      expectEqual(made.status, 201, 'POST /api/v1/fields status');
      fieldId = (JSON.parse(made.body) as { id: string }).id;
    },
    0,
  );
  const me = await get('/api/v1/me', viewerCookie);
  const viewer = (JSON.parse(me.body) as { user: { id: string; name: string } }).user;
  const value = { fieldId, value: [{ id: viewer.id, name: viewer.name, deactivated: false }] };
  const address = `/api/v1/documents/${documentId}/fields/${fieldId}`;
  await step(
    'PUT /api/v1/documents/{id}/fields/{fieldId} sets a user field to the Viewer',
    async () => {
      const set = await put(address, ownerCookie, { value: [viewer.id] });
      expectEqual(set.status, 200, 'PUT /api/v1/documents/{id}/fields/{fieldId} status');
    },
  );
  await step('GET /api/v1/documents/{id} answers the Viewer in the user field', () =>
    hasValue(ownerCookie, documentId, value),
  );
  await step("the Viewer's user value is refused with 403 not_allowed", () =>
    isRefused(address, viewerCookie, []),
  );
  return value;
}

/** After the api restart: document `documentId` (the 20 MB file) still has the user value `value`. */
async function reviewerIsKept(
  cookie: string,
  documentId: string,
  value: FieldValue,
): Promise<void> {
  await step('the 20 MB file still has the Viewer in its user field after the api restarts', () =>
    hasValue(cookie, documentId, value),
  );
}

/** A field the smoke makes by its type: the value it sends, and the value the api saves for it. */
interface TypedFill {
  name: string;
  type: string;
  sent: string | boolean;
  saved: string | boolean;
}

/** The plain day the smoke sets, kept exactly so. */
const dueDate: TypedFill = {
  name: 'Smoke due date',
  type: 'date',
  sent: '2026-03-12',
  saved: '2026-03-12',
};

/** The moment the smoke sets with an offset, saved in UTC to the minute. */
const signedAt: TypedFill = {
  name: 'Smoke signed at',
  type: 'date_time',
  sent: '2026-03-12T10:30+01:00',
  saved: '2026-03-12T09:30:00.000Z',
};

/** The bare address the smoke sets, saved as the full one by the link rule. */
const portal: TypedFill = {
  name: 'Smoke portal',
  type: 'link',
  sent: 'acme.com',
  saved: 'https://acme.com',
};

/** The yes/no answer the smoke sets: No, a real answer that is kept. */
const paid: TypedFill = { name: 'Smoke paid', type: 'yes_no', sent: false, saved: false };

/** The date, date and time, link and yes/no fields the smoke fills in, in order. */
const typedFills = [dueDate, signedAt, portal, paid];

/**
 * Makes the field `fill` names as the owner, sets its value on document `documentId`, checks it
 * comes back exactly as the api saves it, and answers the value.
 */
async function fillTypedField(
  ownerCookie: string,
  documentId: string,
  fill: TypedFill,
): Promise<FieldValue> {
  const value = { fieldId: '', value: fill.saved };
  // Sent once: trying again would answer 409 (the name is taken).
  await step(
    `POST /api/v1/fields makes a ${fill.type} field and answers 201`,
    async () => {
      const field = { name: fill.name, type: fill.type };
      const made = await post('/api/v1/fields', field, ownerCookie);
      expectEqual(made.status, 201, 'POST /api/v1/fields status');
      const answered = JSON.parse(made.body) as { id: string; name: string; type: string };
      value.fieldId = answered.id;
      expectEqual({ name: answered.name, type: answered.type }, field, 'field');
    },
    0,
  );
  await step(
    `PUT /api/v1/documents/{id}/fields/{fieldId} sets ${JSON.stringify(fill.sent)}`,
    async () => {
      const path = `/api/v1/documents/${documentId}/fields/${value.fieldId}`;
      const set = await put(path, ownerCookie, { value: fill.sent });
      expectEqual(set.status, 200, 'PUT /api/v1/documents/{id}/fields/{fieldId} status');
    },
  );
  await step(`GET /api/v1/documents/{id} answers exactly ${JSON.stringify(fill.saved)}`, () =>
    hasValue(ownerCookie, documentId, value),
  );
  return value;
}

/**
 * Makes each of the date, date and time, link and yes/no fields and sets its value on document
 * `documentId`, as {@link fillTypedField}; answers the values in that order.
 */
export async function fillTypedFields(
  ownerCookie: string,
  documentId: string,
): Promise<FieldValue[]> {
  const values: FieldValue[] = [];
  for (const fill of typedFills) values.push(await fillTypedField(ownerCookie, documentId, fill));
  return values;
}

/**
 * Makes the multi-select field "Smoke regions" with the options A and B as the owner, ticks B then
 * A on document `documentId` with the per-option call and checks the document answers `[A, B]`,
 * checks the Viewer may not tick one, and answers the value.
 */
export async function tickRegions(
  ownerCookie: string,
  viewerCookie: string,
  documentId: string,
): Promise<FieldValue> {
  let fieldId = '';
  const options: string[] = [];
  // Sent once: trying again would answer 409 (the names are taken).
  await step(
    'POST /api/v1/fields makes a multi-select field with the options A and B',
    async () => {
      const made = await post(
        '/api/v1/fields',
        { name: 'Smoke regions', type: 'multi_select' },
        ownerCookie,
      );
      expectEqual(made.status, 201, 'POST /api/v1/fields status');
      fieldId = (JSON.parse(made.body) as { id: string }).id;
      for (const name of ['A', 'B']) {
        const added = await post(`/api/v1/fields/${fieldId}/options`, { name }, ownerCookie);
        expectEqual(added.status, 201, 'POST /api/v1/fields/{id}/options status');
        options.push((JSON.parse(added.body) as { id: string }).id);
      }
    },
    0,
  );
  const [a = '', b = ''] = options;
  const optionAddress = (optionId: string) =>
    `/api/v1/documents/${documentId}/fields/${fieldId}/options/${optionId}`;
  const value = { fieldId, value: [a, b] };
  await step(
    'PUT /api/v1/documents/{id}/fields/{fieldId}/options/{optionId} ticks B, then A',
    async () => {
      for (const optionId of [b, a]) {
        const ticked = await put(optionAddress(optionId), ownerCookie);
        expectEqual(ticked.status, 200, 'PUT .../options/{optionId} status');
      }
    },
  );
  await step("GET /api/v1/documents/{id} answers [A, B], in the options' order", () =>
    hasValue(ownerCookie, documentId, value),
  );
  await step("the Viewer's tick is refused with 403 not_allowed", async () => {
    const refused = await put(optionAddress(a), viewerCookie);
    expectEqual(refused.status, 403, 'PUT .../options/{optionId} status');
    expectEqual((JSON.parse(refused.body) as { code?: unknown }).code, 'not_allowed', 'code');
  });
  return value;
}

/**
 * After the api restart: document `documentId` (the 20 MB file) still has the values the smoke set
 * in its number, user, date, date and time, link, yes/no and multi-select fields, and the amount filter still lists
 * it.
 */
export async function fieldsAreKept(
  cookie: string,
  documentId: string,
  kept: { amount: NumberValue; reviewer: FieldValue; typed: FieldValue[]; regions: FieldValue },
): Promise<void> {
  await amountIsKept(cookie, documentId, kept.amount);
  await reviewerIsKept(cookie, documentId, kept.reviewer);
  for (const value of kept.typed) {
    const shown = JSON.stringify(value.value);
    await step(`the 20 MB file still has exactly ${shown} after the api restarts`, () =>
      hasValue(cookie, documentId, value),
    );
  }
  await step(
    'the 20 MB file still has [A, B] in its multi-select field after the api restarts',
    () => hasValue(cookie, documentId, kept.regions),
  );
}

/** Checks that setting `value` at the value address `address` as `cookie` answers 403 not_allowed. */
async function isRefused(address: string, cookie: string, value: unknown): Promise<void> {
  const refused = await put(address, cookie, { value });
  expectEqual(refused.status, 403, 'PUT /api/v1/documents/{id}/fields/{fieldId} status');
  expectEqual((JSON.parse(refused.body) as { code?: unknown }).code, 'not_allowed', 'code');
}

/**
 * Checks that the one-document request answers document `documentId` with exactly `value` for
 * `value`'s field (other fields may have values too).
 */
async function hasValue(cookie: string, documentId: string, value: FieldValue): Promise<void> {
  const answer = await get(`/api/v1/documents/${documentId}`, cookie);
  expectEqual(answer.status, 200, 'GET /api/v1/documents/{id} status');
  const { values = [] } = JSON.parse(answer.body) as { values?: FieldValue[] };
  expectEqual(
    values.find((each) => each.fieldId === value.fieldId),
    value,
    'document value',
  );
}

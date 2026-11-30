import createClient from 'openapi-fetch';
import type { Document } from '@/document-list';
import type { Field } from '@/field-list';
import type { paths } from '@/lib/api/schema.gen';

/** A request the fake api was sent. */
interface Sent {
  method: string;
  path: string;
  body?: unknown;
}

/**
 * The fake api behind the details panel's Fields card: the organization's fields, what it was sent,
 * and how it answers a value change (the document with that value set or cleared, plus
 * `colleague`'s values, unless `refusal` says otherwise). Tests set it up in `beforeEach` with
 * {@link resetFieldsApi}.
 */
export const fieldsApi = {
  fields: [] as Field[],
  sent: [] as Sent[],
  document: undefined as Document | undefined,
  colleague: [] as Document['values'],
  refusal: undefined as { status: number; code: string; detail: string } | undefined,
  /** The field list fails, as when the server is down. */
  fieldsDown: false,
  /** The field list is refused by the flood limit, with this `detail`. */
  fieldsRateLimited: undefined as string | undefined,
  /** How many times the field list was asked for. */
  fieldListings: 0,
};

/** Sets the fake api back to `fields` and `document`, with nothing sent yet. */
export function resetFieldsApi(fields: Field[], document: Document): void {
  Object.assign(fieldsApi, {
    fields,
    sent: [],
    document,
    colleague: [],
    refusal: undefined,
    fieldsDown: false,
    fieldsRateLimited: undefined,
    fieldListings: 0,
  });
}

/** What the fake api answers to `request`. */
async function answer(request: Request): Promise<Response> {
  const api = fieldsApi;
  const path = new URL(request.url).pathname;
  if (request.method === 'GET' && path === '/api/v1/fields') {
    api.fieldListings += 1;
    if (api.fieldsDown) return new Response(null, { status: 502 });
    if (api.fieldsRateLimited !== undefined)
      return Response.json(
        { status: 429, code: 'rate_limited', detail: api.fieldsRateLimited },
        { status: 429 },
      );
    return Response.json({ items: api.fields, nextCursor: null });
  }
  const text = await request.text();
  api.sent.push({
    method: request.method,
    path,
    ...(text ? { body: JSON.parse(text) as unknown } : {}),
  });
  if (api.refusal) {
    const { status, code, detail } = api.refusal;
    return Response.json(
      { type: 'about:blank', title: 'Refused', status, code, detail },
      { status },
    );
  }
  // .../fields/:fieldId, or .../fields/:fieldId/options/:optionId for one option of a multi-select.
  const [fieldId = '', , optionId] = path.split('/fields/')[1]?.split('/') ?? [];
  const before = [...(api.document?.values ?? []), ...api.colleague];
  const rest = before.filter((value) => value.fieldId !== fieldId);
  let set: Document['values'] = [];
  if (optionId !== undefined) {
    const old = before.find((value) => value.fieldId === fieldId)?.value;
    const ids = (Array.isArray(old) ? old : []).filter(
      (id): id is string => typeof id === 'string' && id !== optionId,
    );
    const options = api.fields.find((field) => field.id === fieldId);
    const kept = request.method === 'PUT' ? [...ids, optionId] : ids;
    // In the field's option order, as the api answers.
    const value =
      options && 'options' in options
        ? options.options.map((option) => option.id).filter((id) => kept.includes(id))
        : [];
    if (value.length > 0) set = [{ fieldId, value }];
  } else if (request.method === 'PUT') {
    set = [{ fieldId, value: (JSON.parse(text) as { value: string }).value }];
  }
  const values = api.fields
    .map((field) => [...rest, ...set].find((value) => value.fieldId === field.id))
    .filter((value) => value !== undefined);
  // The fake keeps what it answers, as the api does, so changes sent at once all stay.
  if (api.document) api.document = { ...api.document, values };
  return Response.json({ ...api.document, values });
}

/** An api client talking to the fake api, to stand in for `createApiClient`. */
export const fakeFieldsClient = () =>
  createClient<paths>({ baseUrl: 'http://web.test', fetch: answer });

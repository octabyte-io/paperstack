import { queryTestDatabase } from './postgres.js';

/**
 * Puts `count` text fields named `Field <n>` straight into the database for `to`'s organization,
 * after any it has, made by `to.userId`, for tests that need many fields or another organization's.
 */
export async function addFields(
  databaseUrl: string,
  to: { organizationId: string; userId: string },
  count: number,
): Promise<void> {
  await queryTestDatabase(
    databaseUrl,
    `insert into fields (organization_id, name, type, position, created_by)
     select $1, 'Field ' || n, 'text',
            (select coalesce(max(position), 0) from fields where organization_id = $1) + n, $2
     from generate_series(1, $3::int) as n`,
    [to.organizationId, to.userId, count],
  );
}

/**
 * Puts `count` options named `Option <n>` straight into the database for field `fieldId`, after any
 * it has, for tests that need many options or another organization's.
 */
export async function addOptions(
  databaseUrl: string,
  fieldId: string,
  count: number,
): Promise<void> {
  await queryTestDatabase(
    databaseUrl,
    `insert into field_options (field_id, name, color, position)
     select $1, 'Option ' || n, 'gray',
            (select coalesce(max(position), 0) from field_options where field_id = $1) + n
     from generate_series(1, $2::int) as n`,
    [fieldId, count],
  );
}

/** The calls tests make to fill in and clear values, over HTTP as the harness's owner (or `cookie`). */
export function valueCalls(harness: { url: string; cookie: string }) {
  async function answer(response: Response) {
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }
  const valueUrl = (documentId: string, fieldId: string) =>
    `${harness.url}/api/v1/documents/${documentId}/fields/${fieldId}`;

  return {
    /** Makes a field through the api, with any more `settings` (such as `allowMultiple`), and answers its id. */
    async addField(name: string, type: string, settings: object = {}): Promise<string> {
      const response = await fetch(`${harness.url}/api/v1/fields`, {
        method: 'POST',
        headers: { cookie: harness.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ name, type, ...settings }),
      });
      return ((await response.json()) as { id: string }).id;
    },

    /** Adds an option to a select or multi-select field through the api and answers its id. */
    async addOption(fieldId: string, name: string): Promise<string> {
      const response = await fetch(`${harness.url}/api/v1/fields/${fieldId}/options`, {
        method: 'POST',
        headers: { cookie: harness.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      return ((await response.json()) as { id: string }).id;
    },

    /** Sets a field's value on a document; `value` is sent as the JSON `value`, whatever it is. */
    async set(documentId: string, fieldId: string, value: unknown, cookie = harness.cookie) {
      return answer(
        await fetch(valueUrl(documentId, fieldId), {
          method: 'PUT',
          headers: { cookie, 'content-type': 'application/json' },
          body: JSON.stringify({ value }),
        }),
      );
    },

    /**
     * Adds (`PUT`) or removes (`DELETE`) one option of a multi-select field's value on a document
     * with the per-option call.
     */
    async tick(
      method: 'PUT' | 'DELETE',
      documentId: string,
      fieldId: string,
      optionId: string,
      cookie = harness.cookie,
    ) {
      return answer(
        await fetch(`${valueUrl(documentId, fieldId)}/options/${optionId}`, {
          method,
          headers: { cookie },
        }),
      );
    },

    /** Moves an option of a field directly above option `before` (`null`: to the bottom). */
    async moveOption(fieldId: string, optionId: string, before: string | null) {
      const response = await fetch(`${harness.url}/api/v1/fields/${fieldId}/options/${optionId}`, {
        method: 'PATCH',
        headers: { cookie: harness.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ before }),
      });
      return response.status;
    },

    /** Clears a field's value on a document. */
    async clear(documentId: string, fieldId: string, cookie = harness.cookie) {
      return answer(
        await fetch(valueUrl(documentId, fieldId), { method: 'DELETE', headers: { cookie } }),
      );
    },

    /** Reads one document. */
    async view(id: string, cookie = harness.cookie) {
      return answer(await fetch(`${harness.url}/api/v1/documents/${id}`, { headers: { cookie } }));
    },
  };
}

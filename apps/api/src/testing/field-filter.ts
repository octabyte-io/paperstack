import { addDocuments } from './documents.js';
import { valueCalls } from './fields.js';

/** A documents list answer as the field filter tests read it. */
export interface FilteredPage {
  status: number;
  body: {
    items?: { id: string }[];
    nextCursor?: string | null;
    code?: string;
    fieldIds?: string[];
    userIds?: string[];
    optionIds?: string[];
    errors?: { field: string; message: string }[];
  };
}

/**
 * The calls field filter tests make over HTTP as the harness's owner (or `cookie`): fields and
 * values through the api, documents straight into the database, and the filtered list.
 */
export function filterCalls(harness: {
  url: string;
  cookie: string;
  databaseUrl: string;
  owner: { organizationId: string; userId: string };
}) {
  const values = valueCalls(harness);

  return {
    addField: (name: string, type: string, settings?: object) =>
      values.addField(name, type, settings),

    /**
     * Adds one of the owner's documents at `createdAt` with these values (field id → value as
     * sent: text, or a user field's list of user ids), set through the api, and answers its id.
     */
    async addValued(
      valuesById: Record<string, unknown>,
      createdAt = '2026-10-01T09:00:00Z',
    ): Promise<string> {
      const [id = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1, createdAt);
      for (const [fieldId, value] of Object.entries(valuesById)) {
        const answer = await values.set(id, fieldId, value);
        if (answer.status !== 200)
          throw new Error(`Setting ${JSON.stringify(value)} answered ${String(answer.status)}`);
      }
      return id;
    },

    /** `GET /api/v1/documents` with `query` (from `?`). */
    async list(query: string, cookie = harness.cookie): Promise<FilteredPage> {
      const response = await fetch(`${harness.url}/api/v1/documents${query}`, {
        headers: { cookie },
      });
      return { status: response.status, body: (await response.json()) as FilteredPage['body'] };
    },
  };
}

/** A query string of one `field` parameter per condition, each encoded, starting with `?`. */
export const fieldQuery = (...conditions: string[]): string =>
  `?${conditions.map((condition) => `field=${encodeURIComponent(condition)}`).join('&')}`;

/** The ids a page lists, in order. */
export const idsOf = (page: FilteredPage): string[] | undefined =>
  page.body.items?.map((item) => item.id);

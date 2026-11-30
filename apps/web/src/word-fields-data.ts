import type { Client } from 'openapi-fetch';
import { loadAllPages } from './all-pages';
import type { Field } from './field-list';
import type { paths } from '@/lib/api/schema.gen';
import type { ListedUser } from './user-list';

/**
 * What the search page's Fields menu needs, asked through `client` with the request options
 * `init`: the organization's fields (`'failed'` when they could not be had), and its users,
 * deactivated ones too, when a user field may name them (none otherwise, or when they can't be
 * listed).
 */
export async function loadWordFields(
  client: Client<paths>,
  init: { cache?: 'no-store'; headers?: Headers } = {},
): Promise<{ fields: Field[] | 'failed'; users: ListedUser[] }> {
  let fields: Field[] | undefined;
  try {
    fields = (await client.GET('/api/v1/fields', init)).data?.items;
  } catch {
    fields = undefined;
  }
  if (!fields) return { fields: 'failed', users: [] };
  if (!fields.some(({ type }) => type === 'user')) return { fields, users: [] };
  const users = await loadAllPages(async (cursor) => {
    const { data, response } = await client.GET('/api/v1/users', {
      ...init,
      params: { query: { deactivated: 'include', ...(cursor === undefined ? {} : { cursor }) } },
    });
    return { status: response.status, ...(data && { page: data }) };
  });
  return { fields, users: Array.isArray(users) ? users : [] };
}

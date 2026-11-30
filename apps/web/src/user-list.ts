import type { Client } from 'openapi-fetch';
import { loadAllPages, type Page } from './all-pages';
import { troubleText } from './form-problem';
import { tidyName } from './named-items';
import { createApiClient } from '@/lib/api/client';
import type { components, paths } from '@/lib/api/schema.gen';
import type { LoadRefusal } from './page-load';

/** A user as `GET /api/v1/users` lists them to every role: id, name and whether deactivated. */
export type ListedUser = components['schemas']['ListedUser'];

/**
 * What the user list holds when it couldn't be read, or was refused with `body` (the flood limit's
 * wait, see `troubleText`).
 */
export const usersUnlistedText = (body?: unknown) =>
  `Users couldn't be listed. ${troubleText(body)}`;

/** A page of the users found for what was typed, or why there is none to show. */
type FoundUsers = { kind: 'found'; page: Page<ListedUser> } | { kind: 'failed'; message: string };

/** Which page of the user list to ask for, and whether deactivated users are wanted too. */
interface FindOptions {
  /** The previous page's `nextCursor`; none for the first page. */
  cursor?: string | undefined;
  /** Adds deactivated users, each marked `deactivated` (a filter can still name them). */
  withDeactivated?: boolean;
}

/**
 * The organization's active users (and deactivated ones too, `withDeactivated`) whose name
 * contains `typed` (spaces trimmed and squeezed, as the api reads it; every user for an empty box),
 * A to Z, one page at a time: the first page, or the one after `cursor`.
 */
export async function findUsers(
  typed: string,
  { cursor, withDeactivated = false }: FindOptions = {},
  client: Client<paths> = createApiClient(),
): Promise<FoundUsers> {
  const q = tidyName(typed);
  try {
    const { data, error } = await client.GET('/api/v1/users', {
      params: {
        query: {
          ...(q && { q }),
          ...(cursor && { cursor }),
          ...(withDeactivated && { deactivated: 'include' as const }),
        },
      },
    });
    return data
      ? { kind: 'found', page: data }
      : { kind: 'failed', message: usersUnlistedText(error) };
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return { kind: 'failed', message: usersUnlistedText() };
  }
}

/**
 * Every active user of the organization, A to Z, asked with `init` (such as the visitor's headers
 * on the private network), or why they could not be listed.
 */
export async function loadEveryUser(
  client: Client<paths>,
  init: { cache?: 'no-store'; headers?: Headers } = {},
): Promise<ListedUser[] | LoadRefusal> {
  return loadAllPages(async (cursor) => {
    const { data, response } = await client.GET('/api/v1/users', {
      ...init,
      params: { query: { limit: 100, ...(cursor === undefined ? {} : { cursor }) } },
    });
    return { status: response.status, ...(data && { page: data }) };
  });
}

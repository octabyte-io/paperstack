import { expect } from 'vitest';
import type { FolderLevel } from '../database/schema/index.js';

/** A fetch answer read whole: its status and its body as text, to compare byte for byte. */
export interface RawAnswer {
  status: number;
  text: string;
}

/**
 * Calls `path` on the api at `url` as `cookie`, sending `body` as JSON when given, and any other
 * `headers`.
 */
export async function callApi(
  url: string,
  cookie: string,
  method: string,
  path: string,
  body?: unknown,
  headers: Readonly<Record<string, string>> = {},
): Promise<RawAnswer> {
  const response = await fetch(`${url}${path}`, {
    method,
    headers: {
      ...headers,
      cookie,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, text: await response.text() };
}

/** Answers the JSON body of `GET path` on the api at `url` as `cookie`, failing unless it is a 200. */
export async function readApi<T>(url: string, cookie: string, path: string): Promise<T> {
  const answer = await callApi(url, cookie, 'GET', path);
  expect(answer.status, `GET ${path}: ${answer.text}`).toBe(200);
  return JSON.parse(answer.text) as T;
}

/**
 * Limits folder `folderId` to the users `userIds`, each at `level`, through the api at `url`, as
 * someone with Manage access there (the Owner or an Admin) signed in with `cookie`.
 */
export async function limitFolder(
  url: string,
  cookie: string,
  folderId: string,
  userIds: readonly string[],
  level: FolderLevel = 'delete',
): Promise<void> {
  const access = `/api/v1/folders/${folderId}/access`;
  const limited = await callApi(url, cookie, 'PUT', `${access}/limited`, { limited: true });
  if (limited.status !== 200) throw new Error(`Limiting answered ${String(limited.status)}`);
  for (const userId of userIds) {
    const named = await callApi(url, cookie, 'PUT', `${access}/people/${userId}`, { level });
    if (named.status !== 200) throw new Error(`Naming answered ${String(named.status)}`);
  }
}

/**
 * Limits document `documentId` to `people` (each a user id and level) through the api at `url`, as
 * someone with Manage access on it (the Owner or an Admin) signed in with `cookie`.
 */
export async function limitDocument(
  url: string,
  cookie: string,
  documentId: string,
  people: readonly { userId: string; level: FolderLevel }[],
): Promise<void> {
  const path = `/api/v1/documents/${documentId}/access/limited`;
  const limited = await callApi(url, cookie, 'PUT', path, { limited: true, people });
  if (limited.status !== 200)
    throw new Error(`Limiting answered ${String(limited.status)}: ${limited.text}`);
}

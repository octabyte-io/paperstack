import { queryTestDatabase } from './postgres.js';

// Plugin text (ADR 0114, ADR 0116) as tests hand it in and look at it.

/** An answer as tests read it: its status and its JSON body. */
export interface JsonAnswer {
  status: number;
  body: Record<string, unknown>;
}

/**
 * Hands in `text` (sent as it is, so a test may send something else) for version `number` (`1`
 * unless given) of document `id` on the api at `url`, with `headers` (say, a plugin token's).
 */
export async function handInText(
  url: string,
  id: string,
  text: unknown,
  { number = '1', headers }: { number?: string; headers: Record<string, string> },
): Promise<JsonAnswer> {
  const response = await fetch(`${url}/api/v1/documents/${id}/versions/${number}/plugin-text`, {
    method: 'PUT',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/** Reads `path` (after `/api/v1/documents/`, such as `<id>/text`) on the api at `url` as `cookie`. */
export async function readText(url: string, cookie: string, path: string): Promise<JsonAnswer> {
  const response = await fetch(`${url}/api/v1/documents/${path}`, { headers: { cookie } });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/** Every text row kept, file text and plugin text, as source, plugin name and body, in order. */
export const keptTexts = (databaseUrl: string) =>
  queryTestDatabase(
    databaseUrl,
    `select source, plugin_name as "pluginName", body from document_version_texts
     order by source, plugin_name, body`,
  );

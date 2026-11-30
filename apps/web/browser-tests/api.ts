// What the browser tests set up straight through the api, signed in as the page's user: fields,
// tags and values they need but don't walk on screen.
import type { APIRequestContext } from '@playwright/test';

export interface Named {
  id: string;
  name: string;
}

/** Answers the JSON of a successful api call, or throws with what the api said. */
export async function answer<T>(
  response: Awaited<ReturnType<APIRequestContext['get']>>,
): Promise<T> {
  if (!response.ok()) {
    throw new Error(
      `${response.url()} answered ${String(response.status())}: ${await response.text()}`,
    );
  }
  return (await response.json()) as T;
}

/** The field `name` of `type`, made through the api unless the organization has it already. */
export async function fieldNamed(
  api: APIRequestContext,
  name: string,
  type: string,
): Promise<Named & { options?: Named[] }> {
  const { items } = await answer<{ items: (Named & { options?: Named[] })[] }>(
    await api.get('/api/v1/fields'),
  );
  const found = items.find((field) => field.name === name);
  if (found) return found;
  return answer(await api.post('/api/v1/fields', { data: { name, type } }));
}

/** The tag `name`, made through the api unless the organization has it already. */
export async function tagNamed(api: APIRequestContext, name: string): Promise<Named> {
  const { items } = await answer<{ items: Named[] }>(
    await api.get(`/api/v1/tags?name=${encodeURIComponent(name)}`),
  );
  const found = items.find((tag) => tag.name === name);
  if (found) return found;
  return answer(await api.post('/api/v1/tags', { data: { name, color: 'green' } }));
}

/** Sets `value` in field `fieldId` on document `documentId` through the api. */
export async function setValue(
  api: APIRequestContext,
  documentId: string,
  fieldId: string,
  value: string,
): Promise<void> {
  await answer(
    await api.put(`/api/v1/documents/${documentId}/fields/${fieldId}`, { data: { value } }),
  );
}

/** Puts the tags `tagIds` on the documents `documentIds` through the api. */
export async function addTags(
  api: APIRequestContext,
  documentIds: readonly string[],
  tagIds: readonly string[],
): Promise<void> {
  await answer(await api.post('/api/v1/documents/tags', { data: { documentIds, add: tagIds } }));
}

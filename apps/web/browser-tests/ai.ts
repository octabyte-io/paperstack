// What the AI browser demos share: the smoke stack's fake AI server (compose.smoke.yaml), set up
// through its control address, the "AI suggestions" section, and AI and OCR, which AI needs,
// turned on and uninstalled again through the api.
import {
  invoiceAnswer,
  invoiceTagsAnswer,
  smokeFakeAiAddress,
} from '@paperstack/config/test-files';
import { type APIRequestContext, expect, type Locator } from '@playwright/test';
import { answer } from './api';

export const ai = { name: 'ai', displayName: 'AI' };

/** OCR, which AI needs. */
export const ocr = { name: 'ocr', displayName: 'OCR' };

/** The fake's control address, published by compose.smoke.yaml on this computer only. */
const fakeAiUrl = process.env['BROWSER_TESTS_FAKE_AI_URL'] ?? 'http://127.0.0.1:8998/fake';

/** The fake's address as the worker reaches it, inside the smoke project's network. */
export const fakeAddress = smokeFakeAiAddress;

/** What the fake answers for the INV-2041 invoice, as a real model would. */
export const suggested = invoiceAnswer;

/** The same, with the tags "invoice", "Acme" (the tag acme) and the new "Q3-2026". */
export const suggestedWithTags = invoiceTagsAnswer;

/** Has the fake answer every request from now on with `given` (a `FakeAnswer`). */
export async function fakeAnswers(given: unknown): Promise<void> {
  const set = await fetch(`${fakeAiUrl}/answer`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(given),
  });
  expect(set.status).toBe(204);
}

/** The "AI suggestions" section on a document page (`main`, its main part). */
export const aiSectionIn = (main: Locator) =>
  main.getByRole('region', { name: 'AI suggestions', exact: true });

/** The section's row of the suggestion for `kind`, or its Tags row. */
export const suggestionRow = (section: Locator, kind: 'Title' | 'Description' | 'Tags') =>
  section.getByRole('listitem', { name: kind });

/** Installs AI, points it at the fake with the key `apiKey` and turns it on, through the api. */
export async function aiIsOn(api: APIRequestContext, apiKey: string): Promise<void> {
  await answer(await api.post(`/api/v1/plugins/${ai.name}/install`));
  await answer(
    await api.patch(`/api/v1/plugins/${ai.name}/settings`, {
      data: { settings: { provider: 'other', address: fakeAddress, model: 'llama3.2', apiKey } },
    }),
  );
  await answer(
    await api.post(`/api/v1/plugins/${ai.name}/enable`, {
      data: { approvedScopes: ['documents:write', 'tags:write'] },
    }),
  );
}

/** Turns on OCR, which AI needs, through the api, Auto OCR off. */
export async function ocrIsOn(api: APIRequestContext): Promise<void> {
  await answer(await api.post(`/api/v1/plugins/${ocr.name}/install`));
  await answer(
    await api.patch(`/api/v1/plugins/${ocr.name}/settings`, {
      data: { settings: { autoOcr: false } },
    }),
  );
  await answer(
    await api.post(`/api/v1/plugins/${ocr.name}/enable`, {
      data: { approvedScopes: ['documents:write'] },
    }),
  );
}

/** What AI's and OCR's settings go back to: each one's default. */
const aiSettingsBack = Object.fromEntries(
  ['provider', 'address', 'model', 'apiKey', 'title', 'description', 'tags', 'fields'].map(
    (key) => [key, null],
  ),
);

/** Puts AI's and OCR's settings back, then uninstalls AI and OCR with their data, through the api. */
export async function aiAndOcrUninstalled(api: APIRequestContext): Promise<void> {
  await answer(
    await api.patch(`/api/v1/plugins/${ai.name}/settings`, { data: { settings: aiSettingsBack } }),
  );
  await answer(
    await api.patch(`/api/v1/plugins/${ocr.name}/settings`, {
      data: { settings: { autoOcr: null } },
    }),
  );
  expect((await api.post(`/api/v1/plugins/${ai.name}/disable`)).status()).toBe(200);
  expect((await api.delete(`/api/v1/plugins/${ai.name}?data=delete`)).status()).toBe(204);
  expect((await api.post(`/api/v1/plugins/${ocr.name}/disable`)).status()).toBe(200);
  expect((await api.delete(`/api/v1/plugins/${ocr.name}?data=delete`)).status()).toBe(204);
}

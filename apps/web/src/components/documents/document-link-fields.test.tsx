// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Field } from '@/field-list';
import { fieldsApi as api, resetFieldsApi } from '@/testing/fields-api';
import { fieldsCard, invoice, lines, showFieldsCard } from '@/testing/fields-panel';
import { fakeScreenWidth } from '@/testing/screen-width';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));

vi.mock('@/lib/api/client', async () => ({
  createApiClient: (await import('@/testing/fields-api')).fakeFieldsClient,
}));

const portal: Field = { id: 'f7', name: 'Portal Link', type: 'link', documentCount: 0 };

/** The water bill with Portal Link set to `address`. */
const withLink = (address: string) => ({
  ...invoice,
  values: [{ fieldId: portal.id, value: address }],
});

const longAddress = `https://acme.com/portal/${'invoices/'.repeat(20)}2041`;

beforeEach(() => {
  fakeScreenWidth(false);
  resetFieldsApi([portal], invoice);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The link the Portal Link line shows. */
const portalLink = async () =>
  within(await fieldsCard()).findByRole('link', { name: /acme\.com/u });

/** Opens the Portal Link box with its pencil (or its "+ Add" when empty). */
async function openBox(user: ReturnType<typeof showFieldsCard>) {
  await user.click(await screen.findByRole('button', { name: 'Edit portal link' }));
  return screen.getByRole('textbox', { name: 'Portal Link' });
}

describe('a link value', () => {
  it('shows as blue one-line text that opens in a new tab, safely', async () => {
    showFieldsCard(withLink('https://acme.com/portal'));

    const link = await portalLink();
    expect(link.getAttribute('href')).toBe('https://acme.com/portal');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.className).toContain('text-accent');
    expect(link.className).toContain('truncate');
  });

  it('cuts a long address with "…" and shows it in full as the hover text', async () => {
    showFieldsCard(withLink(longAddress));

    const link = await portalLink();
    expect(link.className).toContain('truncate');
    expect(link.getAttribute('title')).toBe(longAddress);
    expect(link.textContent).toBe(longAddress);
  });

  it('opens the box with the pencil, not by clicking the link', async () => {
    const user = showFieldsCard(withLink('https://acme.com/portal'));

    const box = await openBox(user);

    expect((box as HTMLInputElement).value).toBe('https://acme.com/portal');
  });

  it('saves acme.com as https://acme.com and then shows the full address', async () => {
    const user = showFieldsCard();

    const box = await openBox(user);
    await user.type(box, 'acme.com{Enter}');

    await waitFor(() => {
      expect(lines(screen.getByRole('region', { name: 'Fields' }))).toEqual([
        'Portal Link: https://acme.com',
      ]);
    });
    expect(api.sent).toEqual([
      {
        method: 'PUT',
        path: '/api/v1/documents/d1/fields/f7',
        body: { value: 'https://acme.com' },
      },
    ]);
    expect((await openBox(user)).getAttribute('value')).toBe('https://acme.com');
  });

  it('keeps htp:/x open with a red ring and the message, keeping the text and sending nothing', async () => {
    const user = showFieldsCard();

    const box = await openBox(user);
    await user.type(box, 'htp:/x{Enter}');

    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('alert').textContent).toBe(
      'Enter a web address starting with http:// or https://, like https://example.com.',
    );
    expect((box as HTMLInputElement).value).toBe('htp:/x');
    expect(api.sent).toEqual([]);
  });

  it('shows the message while typing a refused link, before Enter, and drops it once fixed', async () => {
    const user = showFieldsCard();

    const box = await openBox(user);
    await user.type(box, 'htp:/x');

    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('alert').textContent).toBe(
      'Enter a web address starting with http:// or https://, like https://example.com.',
    );
    await user.clear(box);
    await user.type(box, 'acme.com');

    expect(box.getAttribute('aria-invalid')).toBe('false');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(api.sent).toEqual([]);
  });

  it('clears an emptied box with one DELETE and offers Undo', async () => {
    const user = showFieldsCard(withLink('https://acme.com/portal'));
    api.document = withLink('https://acme.com/portal');

    const box = await openBox(user);
    await user.clear(box);
    await user.type(box, '{Enter}');

    expect(await screen.findByText("Cleared 'Portal Link'")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
    expect(lines(await fieldsCard())).toEqual(['Portal Link: Add']);
    expect(api.sent).toEqual([{ method: 'DELETE', path: '/api/v1/documents/d1/fields/f7' }]);
  });

  it('shows a Viewer the link, still opening in a new tab, with no pencil', async () => {
    showFieldsCard(withLink('https://acme.com/portal'), false);

    const link = await portalLink();
    expect(link.getAttribute('target')).toBe('_blank');
    expect(within(await fieldsCard()).queryByRole('button')).toBeNull();
  });
});

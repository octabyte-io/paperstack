// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Field } from '@/field-list';
import { fieldsApi as api, resetFieldsApi } from '@/testing/fields-api';
import { fieldsCard, invoice, lines, openQuickLook, showFieldsCard } from '@/testing/fields-panel';
import { fakeScreenWidth } from '@/testing/screen-width';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));

vi.mock('@/lib/api/client', async () => ({
  createApiClient: (await import('@/testing/fields-api')).fakeFieldsClient,
}));

const field = (id: string, name: string, type: 'text' | 'number' = 'text'): Field => ({
  id,
  name,
  type,
  documentCount: 0,
});

const invoiceNumber = field('f1', 'Invoice Number');
const vendor = field('f2', 'Vendor');
const notes = field('f3', 'Notes');
const amount = field('f4', 'Amount', 'number');

beforeEach(() => {
  fakeScreenWidth(false);
  resetFieldsApi([invoiceNumber, vendor, notes], invoice);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the Fields card', () => {
  it('lists every field in the organization order, empty ones as "+ Add"', async () => {
    showFieldsCard();

    expect(lines(await fieldsCard())).toEqual([
      'Invoice Number: Add',
      'Vendor: City Water',
      'Notes: Add',
    ]);
  });

  it('sits under Tags in the details panel, showing only the fields filled in', async () => {
    openQuickLook();

    const card = await fieldsCard();
    const tags = screen.getByRole('region', { name: 'Tags' });
    expect(tags.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(lines(card)).toEqual(['Vendor: City Water']);
  });

  it('leaves out a value for a field not in the list', async () => {
    api.fields = [invoiceNumber, notes];
    showFieldsCard();

    expect(lines(await fieldsCard())).toEqual(['Invoice Number: Add', 'Notes: Add']);
  });

  it('shows an empty user field as a box to pick a person to someone who may edit', async () => {
    api.fields = [
      invoiceNumber,
      { id: 'f5', name: 'Reviewer', type: 'user', allowMultiple: false, documentCount: 0 },
    ];
    showFieldsCard();

    const card = await fieldsCard();
    expect(lines(card)).toEqual(['Invoice Number: Add', 'Reviewer: ']);
    expect(within(card).getByRole('combobox', { name: 'Pick a user for Reviewer' })).toBeTruthy();
  });

  it('shows a Viewer only the filled fields, read-only', async () => {
    showFieldsCard(invoice, false);

    const card = await fieldsCard();
    expect(lines(card)).toEqual(['Vendor: City Water']);
    expect(within(card).queryByRole('button')).toBeNull();
  });

  it('is hidden from a Viewer when no field is filled', async () => {
    showFieldsCard({ ...invoice, values: [] }, false);

    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Fields' })).toBeNull();
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole('region', { name: 'Fields' })).toBeNull();
  });

  it("tells an editor when the field list couldn't be listed", async () => {
    api.fieldsDown = true;
    showFieldsCard();

    expect((await fieldsCard()).textContent).toContain("Fields couldn't be listed.");
  });

  it('tells an editor how long to wait when the flood limit refused the field list', async () => {
    api.fieldsRateLimited = 'Too many requests. Try again in 7 seconds.';
    showFieldsCard();

    expect((await fieldsCard()).textContent).toContain(
      "Fields couldn't be listed. Too many requests. Try again in 7 seconds.",
    );
  });

  it("is hidden from a Viewer when the field list couldn't be listed", async () => {
    api.fieldsDown = true;
    showFieldsCard(invoice, false);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole('region', { name: 'Fields' })).toBeNull();
  });

  it('is hidden from everyone when the organization has no fields', async () => {
    api.fields = [];
    showFieldsCard();

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole('region', { name: 'Fields' })).toBeNull();
  });
});

/** Opens the box of the field named `name` by clicking its value (or "+ Add"). */
async function openBox(user: ReturnType<typeof showFieldsCard>, name: string) {
  await user.click(await screen.findByRole('button', { name: `Edit ${name.toLowerCase()}` }));
  return screen.getByRole('textbox', { name });
}

describe('editing a value in the Fields card', () => {
  it('saves with one PUT on Enter, shows the "Saved" tick and the document from the answer', async () => {
    api.colleague = [{ fieldId: 'f3', value: 'Paid by card' }];
    const user = showFieldsCard();

    const box = await openBox(user, 'Invoice Number');
    await user.type(box, '  INV-0042 {Enter}');

    const card = await fieldsCard();
    await waitFor(() => {
      expect(lines(card)).toEqual([
        'Invoice Number: INV-0042',
        'Vendor: City Water',
        'Notes: Paid by card',
      ]);
    });
    expect(within(card).getByRole('status').textContent).toContain('Saved');
    expect(api.sent).toEqual([
      { method: 'PUT', path: '/api/v1/documents/d1/fields/f1', body: { value: 'INV-0042' } },
    ]);
  });

  it('saves with one PUT when clicking away', async () => {
    const user = showFieldsCard();

    const box = await openBox(user, 'Vendor');
    await user.clear(box);
    await user.type(box, 'River Water');
    await user.click(screen.getByRole('heading', { name: 'Fields' }));

    await waitFor(() => {
      expect(api.sent).toEqual([
        { method: 'PUT', path: '/api/v1/documents/d1/fields/f2', body: { value: 'River Water' } },
      ]);
    });
    expect(lines(await fieldsCard())).toContain('Vendor: River Water');
  });

  it('cancels on Esc, keeping the saved value and sending nothing', async () => {
    const user = openQuickLook();

    const box = await openBox(user, 'Vendor');
    await user.type(box, ' Ltd{Escape}');

    expect(screen.queryByRole('textbox', { name: 'Vendor' })).toBeNull();
    expect(lines(await fieldsCard())).toContain('Vendor: City Water');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(api.sent).toEqual([]);
  });

  it('sends nothing for an unchanged box', async () => {
    const user = showFieldsCard();

    const box = await openBox(user, 'Vendor');
    expect((box as HTMLInputElement).value).toBe('City Water');
    await user.type(box, '{Enter}');
    await openBox(user, 'Notes');
    await user.click(screen.getByRole('heading', { name: 'Fields' }));

    expect(screen.queryByRole('textbox')).toBeNull();
    expect(api.sent).toEqual([]);
  });

  it('edits only one line at a time', async () => {
    const user = showFieldsCard();

    await openBox(user, 'Invoice Number');
    await openBox(user, 'Notes');

    expect(screen.getAllByRole('textbox').map((box) => box.getAttribute('aria-label'))).toEqual([
      'Notes',
    ]);
  });
});

describe('clearing a value', () => {
  it('sends one DELETE for an emptied box and shows "Cleared" with Undo, which sends one PUT', async () => {
    const user = showFieldsCard();

    const box = await openBox(user, 'Vendor');
    await user.clear(box);
    await user.type(box, '{Enter}');

    const note = await screen.findByText("Cleared 'Vendor'");
    expect(lines(await fieldsCard())).toContain('Vendor: Add');
    expect(api.sent).toEqual([{ method: 'DELETE', path: '/api/v1/documents/d1/fields/f2' }]);

    const toast = note.closest('[role="status"]');
    if (!(toast instanceof HTMLElement)) throw new Error('No toast');
    await user.click(within(toast).getByRole('button', { name: 'Undo' }));

    await waitFor(() => {
      expect(lines(screen.getByRole('region', { name: 'Fields' }))).toContain('Vendor: City Water');
    });
    expect(api.sent.slice(1)).toEqual([
      { method: 'PUT', path: '/api/v1/documents/d1/fields/f2', body: { value: 'City Water' } },
    ]);
  });
});

describe('a value that cannot be saved', () => {
  it('keeps a 256-character text open with a red ring and the reason, sending nothing', async () => {
    const user = showFieldsCard();

    const box = await openBox(user, 'Notes');
    await user.click(box);
    await user.paste('a'.repeat(256));
    await user.keyboard('{Enter}');

    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('alert').textContent).toBe('Must be at most 255 characters.');
    expect(api.sent).toEqual([]);
  });

  it('keeps a text of several lines open with the reason, sending nothing', async () => {
    const user = showFieldsCard();

    const box = await openBox(user, 'Notes');
    await user.click(box);
    await user.paste('Line one Line two');
    await user.click(screen.getByRole('heading', { name: 'Fields' }));

    expect(screen.getByRole('textbox', { name: 'Notes' }).getAttribute('aria-invalid')).toBe(
      'true',
    );
    expect(screen.getByRole('alert').textContent).toBe('Must be one line of text.');
    expect(api.sent).toEqual([]);
  });

  it('refuses a line separator at the end of a text instead of trimming it', async () => {
    const user = showFieldsCard();

    const box = await openBox(user, 'Notes');
    await user.click(box);
    await user.paste('Line one\u2028');
    await user.keyboard('{Enter}');

    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('alert').textContent).toBe('Must be one line of text.');
    expect(api.sent).toEqual([]);
  });

  it('puts the line back and shows the error when the save fails', async () => {
    api.refusal = { status: 500, code: 'internal', detail: 'Something broke.' };
    const user = showFieldsCard();

    const box = await openBox(user, 'Vendor');
    await user.clear(box);
    await user.type(box, 'River Water{Enter}');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain("'Vendor' wasn't saved.");
    expect(lines(await fieldsCard())).toContain('Vendor: City Water');
  });

  it('says "This field was deleted" and drops the field when the api no longer has it', async () => {
    api.refusal = {
      status: 404,
      code: 'field_not_found',
      detail: 'This field does not exist or you cannot see it.',
    };
    const user = showFieldsCard();

    const box = await openBox(user, 'Notes');
    await user.type(box, 'Paid{Enter}');

    expect((await screen.findByRole('alert')).textContent).toContain('This field was deleted');
    expect(lines(await fieldsCard())).toEqual(['Invoice Number: Add', 'Vendor: City Water']);
  });
});

describe('a number value', () => {
  beforeEach(() => {
    api.fields = [vendor, amount];
  });

  it('shows with commas between thousands, and its box opens on the same text', async () => {
    const user = showFieldsCard({ ...invoice, values: [{ fieldId: 'f4', value: '1234.50' }] });

    expect(lines(await fieldsCard())).toContain('Amount: 1,234.50');
    const box = await openBox(user, 'Amount');
    expect((box as HTMLInputElement).value).toBe('1,234.50');
    expect(box.getAttribute('inputmode')).toBe('decimal');

    await user.type(box, '{Enter}');
    expect(api.sent).toEqual([]);
  });

  it('sends what was typed as plain decimal text, hinting how it will show', async () => {
    const user = showFieldsCard();

    const box = await openBox(user, 'Amount');
    await user.type(box, '1,234.50');
    expect(screen.getByText('Shows as 1,234.50')).toBeTruthy();
    await user.type(box, '{Enter}');

    await waitFor(() => {
      expect(api.sent).toEqual([
        { method: 'PUT', path: '/api/v1/documents/d1/fields/f4', body: { value: '1234.50' } },
      ]);
    });
    expect(lines(await fieldsCard())).toContain('Amount: 1,234.50');
  });

  it('keeps a bad number open with a red ring and the reason, sending nothing', async () => {
    const user = showFieldsCard();

    const box = await openBox(user, 'Amount');
    await user.type(box, '12abc{Enter}');

    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('alert').textContent).toBe('Must be a number.');
    expect(screen.queryByText(/Shows as/u)).toBeNull();
    expect(api.sent).toEqual([]);
  });
});

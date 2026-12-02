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

const vendor: Field = { id: 'f2', name: 'Vendor', type: 'text', documentCount: 1 };

/** A select field named Department with these options (id and name), each green. */
function department(options: [id: string, name: string][]): Field {
  return {
    id: 'f5',
    name: 'Department',
    type: 'select',
    documentCount: 0,
    options: options.map(([id, name]) => ({ id, name, color: 'green', documentCount: 0 })),
  };
}

const finance = ['o1', 'Finance'] as [string, string];
const legal = ['o2', 'Legal'] as [string, string];
const sales = ['o3', 'Sales'] as [string, string];

/** The water bill with Finance chosen in Department. */
const inFinance = { ...invoice, values: [...invoice.values, { fieldId: 'f5', value: 'o1' }] };

beforeEach(() => {
  fakeScreenWidth(false);
  resetFieldsApi([vendor, department([finance, legal, sales])], invoice);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Opens the menu of Department by clicking its value (or "+ Add"). */
async function openMenu(user: ReturnType<typeof showFieldsCard>) {
  await user.click(await screen.findByRole('button', { name: 'Edit department' }));
  return screen.getByRole('menu', { name: 'Department' });
}

/** The names of the menu's choices, in order. */
const choices = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitemradio')
    .map((choice) => choice.textContent);

describe('a select field in the Fields card', () => {
  it('shows the chosen option by name, and an empty one as "+ Add" to an editor', async () => {
    showFieldsCard(inFinance);

    expect(lines(await fieldsCard())).toEqual(['Vendor: City Water', 'Department: Finance']);
    cleanup();
    showFieldsCard();
    expect(lines(await fieldsCard())).toEqual(['Vendor: City Water', 'Department: Add']);
  });

  it('shows a Viewer the chosen option read-only, and no empty select fields', async () => {
    showFieldsCard(inFinance, false);

    const card = await fieldsCard();
    expect(lines(card)).toEqual(['Vendor: City Water', 'Department: Finance']);
    expect(within(card).queryByRole('button')).toBeNull();
    cleanup();
    showFieldsCard(invoice, false);
    expect(lines(await fieldsCard())).toEqual(['Vendor: City Water']);
  });
});

describe('choosing an option', () => {
  it('lists "None" first, then the options in order, the chosen one checked', async () => {
    const user = showFieldsCard(inFinance);

    const menu = await openMenu(user);

    expect(choices(menu)).toEqual(['None', 'Finance', 'Legal', 'Sales']);
    expect(
      within(menu).getByRole('menuitemradio', { name: 'Finance' }).getAttribute('aria-checked'),
    ).toBe('true');
  });

  it('has a search box at 11 options but not at 10', async () => {
    const options = (count: number) =>
      Array.from({ length: count }, (_, at): [string, string] => [
        `o${String(at)}`,
        `Option ${String(at)}`,
      ]);
    api.fields = [department(options(10))];
    const user = showFieldsCard();

    await openMenu(user);
    expect(screen.queryByRole('searchbox')).toBeNull();
    cleanup();

    api.fields = [department(options(11))];
    const again = showFieldsCard();
    const menu = await openMenu(again);
    await again.type(screen.getByRole('searchbox', { name: 'Find an option' }), 'option 1');
    expect(choices(menu)).toEqual(['None', 'Option 1', 'Option 10']);
  });

  it('chooses, saves with one PUT and closes the menu in one click', async () => {
    const user = showFieldsCard();

    const menu = await openMenu(user);
    await user.click(within(menu).getByRole('menuitemradio', { name: 'Legal' }));

    expect(screen.queryByRole('menu')).toBeNull();
    await waitFor(() => {
      expect(lines(screen.getByRole('region', { name: 'Fields' }))).toContain('Department: Legal');
    });
    expect(api.sent).toEqual([
      { method: 'PUT', path: '/api/v1/documents/d1/fields/f5', body: { value: 'o2' } },
    ]);
  });

  it('clears with one DELETE on "None", and Undo puts the option back', async () => {
    const user = showFieldsCard(inFinance);

    const menu = await openMenu(user);
    await user.click(within(menu).getByRole('menuitemradio', { name: 'None' }));

    const note = await screen.findByText("Cleared 'Department'");
    expect(lines(await fieldsCard())).toContain('Department: Add');
    expect(api.sent).toEqual([{ method: 'DELETE', path: '/api/v1/documents/d1/fields/f5' }]);
    const toast = note.closest('[role="status"]');
    if (!(toast instanceof HTMLElement)) throw new Error('No toast');
    await user.click(within(toast).getByRole('button', { name: 'Undo' }));

    await waitFor(() => {
      expect(lines(screen.getByRole('region', { name: 'Fields' }))).toContain(
        'Department: Finance',
      );
    });
    expect(api.sent.slice(1)).toEqual([
      { method: 'PUT', path: '/api/v1/documents/d1/fields/f5', body: { value: 'o1' } },
    ]);
  });

  it('closes on Esc, keeping the panel open and sending nothing', async () => {
    const user = openQuickLook(inFinance);

    await openMenu(user);
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(api.sent).toEqual([]);
  });

  it('says so when the field has no options', async () => {
    api.fields = [department([])];
    const user = showFieldsCard();

    const menu = await openMenu(user);

    expect(choices(menu)).toEqual(['None']);
    expect(screen.getByText('This field has no options yet.')).toBeTruthy();
  });

  it('puts the option back and shows the reason when the save fails', async () => {
    api.refusal = { status: 500, code: 'internal', detail: 'Something broke.' };
    const user = showFieldsCard(inFinance);

    const menu = await openMenu(user);
    await user.click(within(menu).getByRole('menuitemradio', { name: 'Sales' }));

    expect((await screen.findByRole('alert')).textContent).toContain("'Department' wasn't saved.");
    expect(lines(await fieldsCard())).toContain('Department: Finance');
  });

  it('says "This option was removed", reloads the fields and keeps the old value', async () => {
    api.refusal = {
      status: 404,
      code: 'option_not_found',
      detail: 'This option does not exist in this field.',
    };
    const user = showFieldsCard(inFinance);

    const menu = await openMenu(user);
    api.fields = [vendor, department([finance, legal])];
    await user.click(within(menu).getByRole('menuitemradio', { name: 'Sales' }));

    expect((await screen.findByRole('alert')).textContent).toContain('This option was removed');
    expect(lines(await fieldsCard())).toContain('Department: Finance');
    expect(api.fieldListings).toBe(2);
    expect(choices(await openMenu(user))).toEqual(['None', 'Finance', 'Legal']);
  });

  it('keeps the line as it is, name left and value right, with the menu under it', async () => {
    const user = showFieldsCard(inFinance);

    const menu = await openMenu(user);
    const card = await fieldsCard();
    expect(lines(card)).toContain('Department: Finance');
    const value = within(card).getByRole('button', { name: 'Edit department' }).closest('dd');
    expect(value?.contains(menu)).toBe(false);
    expect(menu.closest('[data-phone-page]')).toBeNull();
  });

  it('opens as a full page with "‹ Details" to go back on a phone', async () => {
    fakeScreenWidth(true);
    const user = showFieldsCard(inFinance);

    const menu = await openMenu(user);
    const page = menu.closest('[data-phone-page]');
    expect(page).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Details' }));

    expect(screen.queryByRole('menu')).toBeNull();
    expect(lines(await fieldsCard())).toContain('Department: Finance');
    expect(api.sent).toEqual([]);
  });
});

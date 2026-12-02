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

/** A multi-select field named Regions with these options (id and name), each blue. */
function regions(options: [id: string, name: string][]): Field {
  return {
    id: 'f6',
    name: 'Regions',
    type: 'multi_select',
    documentCount: 0,
    options: options.map(([id, name]) => ({ id, name, color: 'blue', documentCount: 0 })),
  };
}

const eu: [string, string] = ['o1', 'EU'];
const us: [string, string] = ['o2', 'US'];
const apac: [string, string] = ['o3', 'APAC'];

/**
 * Opens the panel on the water bill with these options of Regions chosen (none: empty), the fake
 * api holding the same, for someone who may (or may not) edit it.
 */
function open(ids: string[] = [], canEdit = true) {
  const document = {
    ...invoice,
    values: [...invoice.values, ...(ids.length > 0 ? [{ fieldId: 'f6', value: ids }] : [])],
  };
  api.document = document;
  return showFieldsCard(document, canEdit);
}

const address = '/api/v1/documents/d1/fields/f6';

beforeEach(() => {
  fakeScreenWidth(false);
  resetFieldsApi([regions([eu, us, apac])], invoice);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Opens the menu of Regions by clicking its value (or "+ Add"). */
async function openMenu(user: ReturnType<typeof showFieldsCard>) {
  await user.click(await screen.findByRole('button', { name: 'Edit regions' }));
  return screen.getByRole('menu', { name: 'Regions' });
}

/** Each tick box of the menu as "name: ticked or not". */
const ticks = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitemcheckbox')
    .map((box) => `${box.textContent}: ${box.getAttribute('aria-checked') ?? ''}`);

/** Waits until the value of Regions (its menu open or not) shows as `shown`. */
async function regionsShow(shown: string) {
  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'Edit regions' }).textContent).toBe(shown);
  });
}

describe('a multi-select field in the Fields card', () => {
  it("shows the chosen options in the field's option order, at most 2 then +n, and an empty one as + Add", async () => {
    open(['o3', 'o1']);
    expect(lines(await fieldsCard())).toContain('Regions: EUAPAC');
    cleanup();

    open(['o3', 'o2', 'o1']);
    expect(lines(await fieldsCard())).toContain('Regions: EUUS+1');
    cleanup();

    open();
    expect(lines(await fieldsCard())).toContain('Regions: Add');
  });

  it('shows a Viewer the chips read-only, and clicking +n shows every chosen option', async () => {
    const user = open(['o1', 'o2', 'o3'], false);

    const card = await fieldsCard();
    expect(lines(card)).toContain('Regions: EUUS+1');
    expect(within(card).queryByRole('button', { name: 'Edit regions' })).toBeNull();
    await user.click(within(card).getByRole('button', { name: 'Show every regions' }));

    expect(lines(card)).toContain('Regions: EUUSAPAC');
    expect(screen.queryByRole('menuitemcheckbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear all' })).toBeNull();
    expect(api.sent).toEqual([]);
  });
});

describe('ticking options', () => {
  it('shows chosen chips with ×, a search box, "2 of 3 chosen · Clear all" and a tick box each', async () => {
    const user = open(['o1', 'o3']);

    const menu = await openMenu(user);

    const chosen = screen.getByRole('list', { name: 'Chosen regions' });
    expect(
      within(chosen)
        .getAllByRole('listitem')
        .map((chip) => chip.textContent),
    ).toEqual(['EU', 'APAC']);
    expect(within(chosen).getByRole('button', { name: 'Remove EU' })).toBeTruthy();
    expect(screen.getByRole('searchbox', { name: 'Find an option' })).toBeTruthy();
    expect(screen.getByText(/2 of 3 chosen/u).textContent).toBe('2 of 3 chosen ·Clear all');
    expect(ticks(menu)).toEqual(['EU: true', 'US: false', 'APAC: true']);
  });

  it('saves each tick, untick and × with one per-option call, keeping the menu open', async () => {
    const user = open(['o1']);

    const menu = await openMenu(user);
    await user.click(within(menu).getByRole('menuitemcheckbox', { name: 'APAC' }));
    await regionsShow('EUAPAC');
    await user.click(within(menu).getByRole('menuitemcheckbox', { name: 'EU' }));
    await regionsShow('APAC');
    await user.click(screen.getByRole('button', { name: 'Remove APAC' }));
    await regionsShow('Add');

    expect(screen.getByRole('menu', { name: 'Regions' })).toBe(menu);
    expect(api.sent).toEqual([
      { method: 'PUT', path: `${address}/options/o3` },
      { method: 'DELETE', path: `${address}/options/o1` },
      { method: 'DELETE', path: `${address}/options/o3` },
    ]);
  });

  it('finds options by name with the search box', async () => {
    const user = open();

    const menu = await openMenu(user);
    await user.type(screen.getByRole('searchbox', { name: 'Find an option' }), 'u');

    expect(ticks(menu)).toEqual(['EU: false', 'US: false']);
  });

  it('clears every option with one field-level DELETE, and Undo puts them back', async () => {
    const user = open(['o1', 'o2']);

    await openMenu(user);
    await user.click(screen.getByRole('button', { name: 'Clear all' }));

    const note = await screen.findByText("Cleared 'Regions'");
    await regionsShow('Add');
    expect(api.sent).toEqual([{ method: 'DELETE', path: address }]);
    const toast = note.closest('[role="status"]');
    if (!(toast instanceof HTMLElement)) throw new Error('No toast');
    await user.click(within(toast).getByRole('button', { name: 'Undo' }));

    await regionsShow('EUUS');
    expect(api.sent.slice(1)).toEqual([
      { method: 'PUT', path: `${address}/options/o1` },
      { method: 'PUT', path: `${address}/options/o2` },
    ]);
  });

  it('says so when the field has no options', async () => {
    api.fields = [regions([])];
    const user = open();

    const menu = await openMenu(user);

    expect(within(menu).queryByRole('menuitemcheckbox')).toBeNull();
    expect(screen.getByText('This field has no options yet.')).toBeTruthy();
  });

  it('takes a failed tick back and shows the reason', async () => {
    api.refusal = { status: 500, code: 'internal', detail: 'Something broke.' };
    const user = open(['o1']);

    const menu = await openMenu(user);
    await user.click(within(menu).getByRole('menuitemcheckbox', { name: 'US' }));

    expect((await screen.findByRole('alert')).textContent).toContain("'Regions' wasn't saved.");
    await regionsShow('EU');
  });

  it('says "This option was removed", reloads the fields and keeps the old value', async () => {
    api.refusal = {
      status: 404,
      code: 'option_not_found',
      detail: 'This option does not exist in this field.',
    };
    const user = open(['o1']);

    const menu = await openMenu(user);
    api.fields = [regions([eu, us])];
    await user.click(within(menu).getByRole('menuitemcheckbox', { name: 'APAC' }));

    expect((await screen.findByRole('alert')).textContent).toContain('This option was removed');
    await regionsShow('EU');
    await waitFor(() => {
      expect(ticks(screen.getByRole('menu', { name: 'Regions' }))).toEqual([
        'EU: true',
        'US: false',
      ]);
    });
  });

  it('keeps the line as it is, name left and value right, with the menu under it', async () => {
    const user = open(['o1']);

    const menu = await openMenu(user);
    const card = await fieldsCard();
    expect(lines(card)).toContain('Regions: EU');
    const value = within(card).getByRole('button', { name: 'Edit regions' }).closest('dd');
    expect(value?.contains(menu)).toBe(false);
    expect(menu.closest('[data-phone-page]')).toBeNull();
  });

  it('opens as a full page with "‹ Details" to go back on a phone', async () => {
    fakeScreenWidth(true);
    const user = open(['o1']);

    const menu = await openMenu(user);
    expect(menu.closest('[data-phone-page]')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Details' }));

    expect(screen.queryByRole('menu')).toBeNull();
    expect(api.sent).toEqual([]);
  });
});

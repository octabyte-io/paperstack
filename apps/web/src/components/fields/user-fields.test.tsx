// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Field } from '@/field-list';
import type { paths } from '@/lib/api/schema.gen';
import { FieldTable } from './field-table';

/** What the fake api is sent; it answers the field as changed or made, unless `refusal` is set. */
const api = vi.hoisted(() => ({
  sent: [] as { method: string; path: string; body: unknown }[],
  refusal: undefined as object | undefined,
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: async (request: Request) => {
        const body = (await request.json()) as Record<string, unknown>;
        const path = new URL(request.url).pathname;
        api.sent.push({ method: request.method, path, body });
        if (api.refusal) return Response.json(api.refusal, { status: 409 });
        const made = { id: 'new', documentCount: 0, ...body };
        const changed = fields.find((item) => path.endsWith(`/${item.id}`));
        return Response.json(changed ? { ...changed, ...body } : made);
      },
    }),
}));

const fields: Field[] = [
  { id: 'f1', name: 'Reviewer', type: 'user', allowMultiple: false, documentCount: 3 },
  { id: 'f2', name: 'Approvers', type: 'user', allowMultiple: true, documentCount: 12 },
  { id: 'f3', name: 'Vendor', type: 'text', documentCount: 0 },
];

beforeEach(() => {
  api.sent = [];
  api.refusal = undefined;
});

afterEach(() => {
  cleanup();
});

function showTable() {
  render(<FieldTable fields={fields} />);
  return userEvent.setup();
}

/** The row of the field named `name`. */
function rowOf(name: string): HTMLElement {
  const row = screen
    .getAllByRole('row')
    .find((each) => each.querySelector('[data-field-name]')?.textContent === name);
  if (!row) throw new Error(`No row for ${name}`);
  return row;
}

/** What the Type column says for the field named `name`. */
const typeOf = (name: string) => within(rowOf(name)).getAllByRole('cell')[2]?.textContent;

async function openMenu(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('button', { name: `More for ${name}` }));
  return screen.findByRole('menu');
}

describe('making a user field', () => {
  async function startNewField() {
    const user = showTable();
    await user.click(screen.getByRole('button', { name: 'New field' }));
    return user;
  }

  const allowMore = () => screen.queryByRole('switch', { name: 'Allow more than one person' });
  const previewChips = () => within(screen.getByLabelText('Preview')).queryAllByRole('listitem');

  it('offers User in the type switch, with "Allow more than one person" off and one example chip', async () => {
    const user = await startNewField();

    expect(allowMore()).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'User' }));

    expect(allowMore()?.getAttribute('aria-checked')).toBe('false');
    expect(previewChips().map((chip) => chip.textContent)).toEqual(['SHSara Hill']);
  });

  it('shows two example chips when the switch is on, and sends allowMultiple', async () => {
    const user = await startNewField();
    await user.type(screen.getByRole('textbox', { name: 'Field name' }), 'Approvers');
    await user.click(screen.getByRole('radio', { name: 'User' }));

    await user.click(allowMore() ?? document.body);

    expect(allowMore()?.getAttribute('aria-checked')).toBe('true');
    expect(previewChips().map((chip) => chip.textContent)).toEqual(['SHSara Hill', 'TRTom Reed']);
    await user.click(screen.getByRole('button', { name: 'Add field' }));
    await waitFor(() => {
      expect(rowOf('Approvers')).toBeDefined();
    });
    expect(api.sent).toEqual([
      {
        method: 'POST',
        path: '/api/v1/fields',
        body: { name: 'Approvers', type: 'user', allowMultiple: true },
      },
    ]);
  });

  it('sends no allowMultiple for a text field, even after looking at User', async () => {
    const user = await startNewField();
    await user.type(screen.getByRole('textbox', { name: 'Field name' }), 'Supplier');
    await user.click(screen.getByRole('radio', { name: 'User' }));
    await user.click(allowMore() ?? document.body);
    await user.click(screen.getByRole('radio', { name: 'Text' }));

    expect(allowMore()).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add field' }));
    await waitFor(() => {
      expect(api.sent).toEqual([
        { method: 'POST', path: '/api/v1/fields', body: { name: 'Supplier', type: 'text' } },
      ]);
    });
  });
});

describe('a user field in the table', () => {
  it('reads "User" for one person and "User · many" for several in the Type column', () => {
    showTable();

    expect([typeOf('Reviewer'), typeOf('Approvers'), typeOf('Vendor')]).toEqual([
      'User',
      'User · many',
      'Text',
    ]);
  });

  it('offers the setting in the ⋯ menu of user fields only', async () => {
    const user = showTable();

    const one = await openMenu(user, 'Reviewer');
    expect(within(one).queryByRole('menuitem', { name: 'Allow more than one person' })).not.toBe(
      null,
    );
    await user.keyboard('{Escape}');
    const many = await openMenu(user, 'Approvers');
    expect(within(many).queryByRole('menuitem', { name: 'Allow only one person' })).not.toBe(null);
    await user.keyboard('{Escape}');
    const text = await openMenu(user, 'Vendor');
    expect(within(text).queryByRole('menuitem', { name: /person/ })).toBeNull();
  });

  it('saves "Allow more than one person" at once and shows it', async () => {
    const user = showTable();

    const menu = await openMenu(user, 'Reviewer');
    await user.click(within(menu).getByRole('menuitem', { name: 'Allow more than one person' }));

    await waitFor(() => {
      expect(typeOf('Reviewer')).toBe('User · many');
    });
    expect(api.sent).toEqual([
      { method: 'PATCH', path: '/api/v1/fields/f1', body: { allowMultiple: true } },
    ]);
  });

  it('shows a 409 field_has_multiple_people in the row and leaves the setting as it was', async () => {
    const detail = '12 documents have more than one person in Approvers. Leave one on each first.';
    api.refusal = {
      type: 'about:blank',
      title: 'Conflict',
      status: 409,
      code: 'field_has_multiple_people',
      detail,
      documentCount: 12,
    };
    const user = showTable();

    const menu = await openMenu(user, 'Approvers');
    await user.click(within(menu).getByRole('menuitem', { name: 'Allow only one person' }));

    const note = await screen.findByRole('alert');
    expect(note.textContent).toBe(detail);
    expect(note.closest('[role="row"]')).toBe(rowOf('Approvers'));
    expect(typeOf('Approvers')).toBe('User · many');
    expect(api.sent).toEqual([
      { method: 'PATCH', path: '/api/v1/fields/f2', body: { allowMultiple: false } },
    ]);
  });
});

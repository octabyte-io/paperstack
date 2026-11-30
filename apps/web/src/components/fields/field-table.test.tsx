// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Field } from '@/field-list';
import type { paths } from '@/lib/api/schema.gen';
import { expectLearnMore } from '@/testing/learn-more';
import { FieldTable } from './field-table';

/** What the fake api is sent, and how it answers: the field as changed, unless `answer` says otherwise. */
const api = vi.hoisted(() => ({
  sent: [] as { method: string; path: string; body: unknown }[],
  answer: undefined as { status: number; body: unknown } | undefined,
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: async (request: Request) => {
        const text = await request.text();
        const body = (text ? JSON.parse(text) : undefined) as { name?: string } | undefined;
        const path = new URL(request.url).pathname;
        api.sent.push({ method: request.method, path, body });
        if (api.answer) return Response.json(api.answer.body, { status: api.answer.status });
        if (request.method === 'DELETE') return new Response(null, { status: 204 });
        const id = path.split('/').at(-1) ?? '';
        const field = fields.find((item) => item.id === id);
        return Response.json({ ...field, ...(body?.name ? { name: body.name } : {}) });
      },
    }),
}));

const field = (id: string, name: string, documentCount = 0): Field => ({
  id,
  name,
  type: 'text',
  documentCount,
});

const fields = [field('f1', 'Amount', 128), field('f2', 'Vendor'), field('f3', 'Due')];

beforeEach(() => {
  api.sent = [];
  api.answer = undefined;
});

afterEach(() => {
  cleanup();
});

function showTable() {
  render(<FieldTable fields={fields} />);
  return userEvent.setup();
}

/** The field names the table shows, in order. */
const shownNames = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.querySelector('[data-field-name]')?.textContent);

/** The row of the field named `name`. */
function rowOf(name: string): HTMLElement {
  const row = screen
    .getAllByRole('row')
    .find((each) => each.querySelector('[data-field-name]')?.textContent === name);
  if (!row) throw new Error(`No row for ${name}`);
  return row;
}

/** What a browser's drag carries, as far as the rows use it (jsdom has none of its own). */
const dataTransfer = {
  effectAllowed: 'none',
  dropEffect: 'none',
  setData: () => undefined,
  setDragImage: () => undefined,
};

async function openMenu(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('button', { name: `More for ${name}` }));
  return screen.findByRole('menu');
}

describe('the Fields page', () => {
  it.each([
    ['with fields', fields],
    ['with no fields yet', []],
  ])('links to "Managing custom fields" in the User guide, %s', (_, shown) => {
    render(<FieldTable fields={shown} />);

    expectLearnMore(document.body, {
      topic: 'managing custom fields',
      page: 'user/managing-custom-fields.md',
    });
  });
});

describe('renaming a field in its row', () => {
  it('saves the tidied name on Enter and shows it', async () => {
    const user = showTable();

    await user.click(screen.getByRole('button', { name: 'Rename Vendor' }));
    const box = screen.getByRole('textbox', { name: 'Field name' });
    await user.clear(box);
    await user.type(box, '  Supplier   name {Enter}');

    await waitFor(() => {
      expect(shownNames()).toEqual(['Amount', 'Supplier name', 'Due']);
    });
    expect(api.sent).toEqual([
      { method: 'PATCH', path: '/api/v1/fields/f2', body: { name: 'Supplier name' } },
    ]);
  });

  it('saves when clicking away, opened from the ⋯ menu', async () => {
    const user = showTable();

    const menu = await openMenu(user, 'Due');
    await user.click(within(menu).getByRole('menuitem', { name: 'Rename' }));
    const box = await screen.findByRole('textbox', { name: 'Field name' });
    await user.clear(box);
    await user.type(box, 'Due on');
    await user.click(document.body);

    await waitFor(() => {
      expect(shownNames()).toEqual(['Amount', 'Vendor', 'Due on']);
    });
    expect(api.sent).toEqual([
      { method: 'PATCH', path: '/api/v1/fields/f3', body: { name: 'Due on' } },
    ]);
  });

  it('cancels on Esc, sending nothing', async () => {
    const user = showTable();

    await user.click(screen.getByRole('button', { name: 'Rename Amount' }));
    await user.type(screen.getByRole('textbox', { name: 'Field name' }), ' total{Escape}');

    expect(screen.queryByRole('textbox', { name: 'Field name' })).toBeNull();
    expect(shownNames()).toEqual(['Amount', 'Vendor', 'Due']);
    expect(api.sent).toEqual([]);
  });

  it('shows a taken name in the row and keeps the box open', async () => {
    api.answer = {
      status: 409,
      body: {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'field_name_taken',
        detail: "A field named 'Amount' already exists.",
        field: fields[0],
      },
    };
    const user = showTable();

    await user.click(screen.getByRole('button', { name: 'Rename Vendor' }));
    const box = screen.getByRole('textbox', { name: 'Field name' });
    await user.clear(box);
    await user.type(box, 'amount{Enter}');

    const note = await screen.findByRole('alert');
    expect(note.textContent).toBe("A field named 'Amount' already exists.");
    expect(note.closest('[role="row"]')).toBe(box.closest('[role="row"]'));
    expect(screen.getByRole('textbox', { name: 'Field name' })).toBeDefined();
  });
});

describe('reordering fields', () => {
  it('turns Move up off on the first row and Move down off on the last', async () => {
    const user = showTable();

    const first = await openMenu(user, 'Amount');
    const disabled = (menu: HTMLElement, name: string) =>
      within(menu).getByRole('menuitem', { name }).getAttribute('aria-disabled') === 'true';
    expect([disabled(first, 'Move up'), disabled(first, 'Move down')]).toEqual([true, false]);
    await user.keyboard('{Escape}');

    const last = await openMenu(user, 'Due');
    expect([disabled(last, 'Move up'), disabled(last, 'Move down')]).toEqual([false, true]);
  });

  it('moves up with one request naming the field it now sits above', async () => {
    const user = showTable();

    const menu = await openMenu(user, 'Due');
    await user.click(within(menu).getByRole('menuitem', { name: 'Move up' }));

    expect(shownNames()).toEqual(['Amount', 'Due', 'Vendor']);
    await waitFor(() => {
      expect(api.sent).toEqual([
        { method: 'PATCH', path: '/api/v1/fields/f3', body: { before: 'f2' } },
      ]);
    });
  });

  it('moves down to the end with `before: null`', async () => {
    const user = showTable();

    const menu = await openMenu(user, 'Vendor');
    await user.click(within(menu).getByRole('menuitem', { name: 'Move down' }));

    expect(shownNames()).toEqual(['Amount', 'Due', 'Vendor']);
    await waitFor(() => {
      expect(api.sent).toEqual([
        { method: 'PATCH', path: '/api/v1/fields/f2', body: { before: null } },
      ]);
    });
  });

  it('drags a field by its grip onto another row, taking its place', () => {
    showTable();

    fireEvent.dragStart(screen.getByLabelText('Drag to move Amount'), { dataTransfer });
    fireEvent.dragOver(rowOf('Due'), { dataTransfer });
    fireEvent.drop(rowOf('Due'));

    expect(shownNames()).toEqual(['Vendor', 'Due', 'Amount']);
    expect(api.sent).toEqual([]);
    return waitFor(() => {
      expect(api.sent).toEqual([
        { method: 'PATCH', path: '/api/v1/fields/f1', body: { before: null } },
      ]);
    });
  });

  it('drags a field up above the row it lands on', async () => {
    showTable();

    fireEvent.dragStart(screen.getByLabelText('Drag to move Due'), { dataTransfer });
    fireEvent.dragOver(rowOf('Amount'), { dataTransfer });
    fireEvent.drop(rowOf('Amount'));

    expect(shownNames()).toEqual(['Due', 'Amount', 'Vendor']);
    await waitFor(() => {
      expect(api.sent).toEqual([
        { method: 'PATCH', path: '/api/v1/fields/f3', body: { before: 'f1' } },
      ]);
    });
  });

  it('puts the row back and shows the error when the save fails', async () => {
    api.answer = { status: 500, body: { code: 'internal_error' } };
    const user = showTable();

    const menu = await openMenu(user, 'Amount');
    await user.click(within(menu).getByRole('menuitem', { name: 'Move down' }));

    const note = await screen.findByRole('alert');
    expect(note.textContent).toBe(
      "PaperStack's server had a problem or didn't answer. Try again in a moment.",
    );
    expect(shownNames()).toEqual(['Amount', 'Vendor', 'Due']);
    expect(note.closest('[role="row"]')).toBe(rowOf('Amount'));
  });
});

describe('deleting a field', () => {
  async function askToDelete(user: ReturnType<typeof userEvent.setup>, name: string) {
    const menu = await openMenu(user, name);
    await user.click(within(menu).getByRole('menuitem', { name: 'Delete' }));
    return screen.findByRole('alertdialog');
  }

  it('names the values lost, Trash included, on the confirm button', async () => {
    const user = showTable();

    const confirm = await askToDelete(user, 'Amount');

    expect(within(confirm).getByRole('heading').textContent).toBe("Delete the field 'Amount'?");
    expect(confirm.textContent).toContain(
      "Its value will be deleted from 128 documents, and from any in the Trash. The documents stay. This can't be undone.",
    );
    expect(
      within(confirm).getByRole('button', { name: 'Delete field and 128 values' }),
    ).toBeDefined();
  });

  it('says no document has a value, and reads "Delete field", when none has', async () => {
    const user = showTable();

    const confirm = await askToDelete(user, 'Vendor');

    expect(confirm.textContent).toContain(
      "No documents have a value for it. Any in the Trash that has one loses it. This can't be undone.",
    );
    expect(within(confirm).getByRole('button', { name: 'Delete field' })).toBeDefined();
  });

  it('sends one DELETE and drops the row once confirmed', async () => {
    const user = showTable();

    const confirm = await askToDelete(user, 'Amount');
    await user.click(within(confirm).getByRole('button', { name: 'Delete field and 128 values' }));

    await waitFor(() => {
      expect(shownNames()).toEqual(['Vendor', 'Due']);
    });
    expect(api.sent).toEqual([{ method: 'DELETE', path: '/api/v1/fields/f1', body: undefined }]);
  });

  it('sends nothing on Cancel', async () => {
    const user = showTable();

    const confirm = await askToDelete(user, 'Amount');
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));

    expect(api.sent).toEqual([]);
    expect(shownNames()).toEqual(['Amount', 'Vendor', 'Due']);
  });

  it('keeps the row and shows the error when the delete fails', async () => {
    api.answer = { status: 500, body: { code: 'internal_error' } };
    const user = showTable();

    const confirm = await askToDelete(user, 'Amount');
    await user.click(within(confirm).getByRole('button', { name: 'Delete field and 128 values' }));

    const note = await screen.findByRole('alert');
    expect(note.textContent).toBe(
      "Not deleted. PaperStack's server had a problem or didn't answer. Try again in a moment.",
    );
    expect(shownNames()).toEqual(['Amount', 'Vendor', 'Due']);
    expect(note.closest('[role="row"]')).toBe(rowOf('Amount'));
  });
});

describe('choosing the new field type', () => {
  it('lists every type in the switch itself, in order', async () => {
    const user = showTable();

    await user.click(screen.getByRole('button', { name: 'New field' }));
    const types = within(screen.getByRole('radiogroup', { name: 'Type' })).getAllByRole('radio');

    expect(types.map((type) => type.textContent)).toEqual([
      'Text',
      'Number',
      'User',
      'Select',
      'Multi-select',
      'Date',
      'Date and time',
      'Yes/no',
      'Link',
    ]);
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
  });

  it('greys out no type: every one can be chosen now', async () => {
    const user = showTable();

    await user.click(screen.getByRole('button', { name: 'New field' }));
    const types = within(screen.getByRole('radiogroup', { name: 'Type' })).getAllByRole('radio');

    expect(types.filter((type) => type.getAttribute('aria-disabled') === 'true')).toEqual([]);
  });
});

describe('link fields', () => {
  it('offers Link as a type, previewing an empty value as "+ Add", and creates one', async () => {
    const user = showTable();
    await user.click(screen.getByRole('button', { name: 'New field' }));

    await user.type(screen.getByRole('textbox', { name: 'Field name' }), 'Portal Link');
    await user.click(screen.getByRole('radio', { name: 'Link' }));
    expect(screen.getByRole('radio', { name: 'Link' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByLabelText('Preview').textContent).toBe('Portal Link+ Add');
    await user.click(screen.getByRole('button', { name: 'Add field' }));

    await waitFor(() => {
      expect(api.sent).toEqual([
        { method: 'POST', path: '/api/v1/fields', body: { name: 'Portal Link', type: 'link' } },
      ]);
    });
  });
});

describe('select and multi-select fields', () => {
  const department: Field = {
    id: 'f4',
    name: 'Department',
    type: 'select',
    documentCount: 0,
    options: [
      { id: 'o1', name: 'Finance', color: 'green', documentCount: 0 },
      { id: 'o2', name: 'Legal', color: 'blue', documentCount: 0 },
    ],
  };

  it('offers Select and Multi-select as types, previewing a value as chips', async () => {
    const user = showTable();
    await user.click(screen.getByRole('button', { name: 'New field' }));
    const preview = screen.getByLabelText('Preview');

    await user.click(screen.getByRole('radio', { name: 'Select' }));
    expect(screen.getByRole('radio', { name: 'Select' }).getAttribute('aria-checked')).toBe('true');
    expect(preview.textContent).toBe('Field nameOption');

    await user.click(screen.getByRole('radio', { name: 'Multi-select' }));
    expect(preview.textContent).toBe('Field nameOption 1Option 2');
  });

  it('creates a select field with the chosen type', async () => {
    const user = showTable();
    await user.click(screen.getByRole('button', { name: 'New field' }));

    await user.type(screen.getByRole('textbox', { name: 'Field name' }), 'Regions');
    await user.click(screen.getByRole('radio', { name: 'Multi-select' }));
    await user.click(screen.getByRole('button', { name: 'Add field' }));

    await waitFor(() => {
      expect(api.sent).toEqual([
        { method: 'POST', path: '/api/v1/fields', body: { name: 'Regions', type: 'multi_select' } },
      ]);
    });
  });

  it('links its row to its options page, saying how many options it has', () => {
    render(<FieldTable fields={[...fields, department]} />);

    const link = within(rowOf('Department')).getByRole('link', { name: 'Options (2)' });
    expect(link.getAttribute('href')).toBe('/settings/fields/f4');
    expect(within(rowOf('Amount')).queryByRole('link')).toBeNull();
  });

  it('offers "Manage options" in its ⋯ menu, opening its options page', async () => {
    render(<FieldTable fields={[...fields, department]} />);
    const user = userEvent.setup();

    const menu = await openMenu(user, 'Department');
    const item = within(menu).getByRole('menuitem', { name: 'Manage options' });

    expect(item.getAttribute('href')).toBe('/settings/fields/f4');
  });

  it('offers no "Manage options" for a text field', async () => {
    const user = showTable();

    const menu = await openMenu(user, 'Amount');

    expect(within(menu).queryByRole('menuitem', { name: 'Manage options' })).toBeNull();
  });
});

describe('making a new field', () => {
  it.each([
    { label: 'Date', type: 'date', name: 'Due Date', preview: 'Due Date' },
    { label: 'Date and time', type: 'date_time', name: 'Signed At', preview: 'Signed At' },
    // A yes/no field's line shows its switch on "Not set", never "+ Add".
    { label: 'Yes/no', type: 'yes_no', name: 'Paid', preview: 'PaidNot setYesNo' },
  ])(
    'makes a $label field, chosen in the type switch, with its line previewed',
    async ({ label, type, name, preview }) => {
      api.answer = { status: 201, body: { id: 'f4', name, type, documentCount: 0 } };
      const user = showTable();

      await user.click(screen.getByRole('button', { name: 'New field' }));
      await user.type(screen.getByRole('textbox', { name: 'Field name' }), name);
      const choice = screen.getByRole('radio', { name: label });
      expect(choice.getAttribute('aria-disabled')).toBeNull();
      await user.click(choice);
      expect(choice.getAttribute('aria-checked')).toBe('true');
      expect(screen.getByLabelText('Preview').textContent).toContain(preview);
      await user.click(screen.getByRole('button', { name: 'Add field' }));

      await waitFor(() => {
        expect(shownNames()).toEqual(['Amount', 'Vendor', 'Due', name]);
      });
      expect(rowOf(name).textContent).toContain(label);
      expect(api.sent).toEqual([{ method: 'POST', path: '/api/v1/fields', body: { name, type } }]);
    },
  );
});

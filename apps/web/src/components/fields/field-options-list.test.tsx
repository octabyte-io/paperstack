// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OptionField } from '@/field-list';
import type { paths } from '@/lib/api/schema.gen';
import { FieldOptionsList } from './field-options-list';

/** What the fake api is sent, and how it answers: the option as added, unless `answer` says otherwise. */
const api = vi.hoisted(() => ({
  sent: [] as { method: string; path: string; body: unknown }[],
  answer: undefined as { status: number; body: unknown } | undefined,
  /** The field list as `GET /api/v1/fields` answers it now; the page as loaded, unless changed. */
  fields: undefined as OptionField[] | undefined,
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: async (request: Request) => {
        const text = await request.text();
        const body = (text ? JSON.parse(text) : undefined) as { name: string };
        const path = new URL(request.url).pathname;
        if (request.method === 'GET') return Response.json({ items: api.fields ?? [department] });
        api.sent.push({ method: request.method, path, body });
        if (api.answer) return Response.json(api.answer.body, { status: api.answer.status });
        if (request.method === 'DELETE') return new Response(null, { status: 204 });
        if (request.method === 'PATCH') {
          const changed = department.options.find((item) => item.id === path.split('/').at(-1));
          return Response.json({ ...changed, ...body });
        }
        const option = { id: `o-${body.name}`, name: body.name, color: 'teal', documentCount: 0 };
        return Response.json(option, { status: 201 });
      },
    }),
}));

const department: OptionField = {
  id: 'f1',
  name: 'Department',
  type: 'select',
  documentCount: 3,
  options: [
    { id: 'o1', name: 'Finance', color: 'green', documentCount: 2 },
    { id: 'o2', name: 'Legal', color: 'blue', documentCount: 1 },
    { id: 'o3', name: 'HR', color: 'pink', documentCount: 0 },
  ],
};

beforeEach(() => {
  api.sent = [];
  api.answer = undefined;
  api.fields = undefined;
});

afterEach(() => {
  cleanup();
});

function showPage(field: OptionField = department) {
  render(<FieldOptionsList field={field} />);
  return userEvent.setup();
}

/** Each option row as "name: document count", in order. */
const shownRows = () =>
  within(screen.getByRole('table', { name: 'Options' }))
    .getAllByRole('row')
    .slice(1)
    .map((row) => {
      const [, option, , count] = within(row).getAllByRole('cell');
      return `${option?.textContent ?? ''}: ${count?.textContent ?? ''}`;
    });

const addBox = () => screen.getByRole('textbox', { name: 'Add an option' });

describe("a field's options page", () => {
  it('reads like a path back to the Fields table', () => {
    showPage();

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Department');
    expect(screen.getByRole('link', { name: 'Fields' }).getAttribute('href')).toBe(
      '/settings/fields',
    );
  });

  it('lists the options as chips in order, each with its document count', () => {
    showPage();

    expect(shownRows()).toEqual(['Finance: 2 documents', 'Legal: 1 document', 'HR: No documents']);
    expect(screen.queryByText(/has no options yet/)).toBeNull();
  });

  it('says so above the add box when the field has no options', () => {
    showPage({ ...department, options: [] });

    expect(shownRows()).toEqual([]);
    expect(
      screen.getByText('Department has no options yet. Add the first one below.'),
    ).toBeTruthy();
    expect(addBox()).toBeTruthy();
  });
});

describe('adding options', () => {
  it('adds each typed option on Enter at the end, clearing the box and keeping it ready', async () => {
    const user = showPage({ ...department, options: [] });

    await user.type(addBox(), 'Finance{Enter}');
    await waitFor(() => {
      expect(addBox()).toHaveProperty('value', '');
    });
    await user.type(addBox(), '  Human   Resources {Enter}');

    await waitFor(() => {
      expect(shownRows()).toEqual(['Finance: No documents', 'Human Resources: No documents']);
    });
    expect(document.activeElement).toBe(addBox());
    expect(api.sent).toEqual([
      { method: 'POST', path: '/api/v1/fields/f1/options', body: { name: 'Finance' } },
      { method: 'POST', path: '/api/v1/fields/f1/options', body: { name: 'Human Resources' } },
    ]);
    expect(screen.queryByText(/has no options yet/)).toBeNull();
  });

  it('shows a taken name next to the box and keeps what was typed', async () => {
    api.answer = {
      status: 409,
      body: {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'option_name_taken',
        detail: "An option named 'Finance' already exists.",
      },
    };
    const user = showPage();

    await user.type(addBox(), 'finance{Enter}');

    expect((await screen.findByRole('alert')).textContent).toBe(
      "An option named 'Finance' already exists.",
    );
    expect(addBox()).toHaveProperty('value', 'finance');
    expect(shownRows()).toHaveLength(3);
  });

  it('says the field has the most options allowed at the 200 cap', async () => {
    api.answer = {
      status: 409,
      body: {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'too_many_options',
        detail: 'A field can have at most 200 options.',
      },
    };
    const user = showPage();

    await user.type(addBox(), 'Sales{Enter}');

    expect((await screen.findByRole('alert')).textContent).toBe(
      'This field has the most options allowed (200). Remove one to add another.',
    );
  });

  it("shows the api's message for a blank name", async () => {
    api.answer = {
      status: 400,
      body: {
        type: 'about:blank',
        title: 'Bad Request',
        status: 400,
        code: 'validation_failed',
        detail: 'The request is not valid.',
        errors: [{ field: 'name', message: "Option name can't be empty." }],
      },
    };
    const user = showPage();

    await user.type(addBox(), '   {Enter}');

    expect((await screen.findByRole('alert')).textContent).toBe("Option name can't be empty.");
  });
});

/** The row of the option named `name`. */
function rowOf(name: string): HTMLElement {
  const row = screen
    .getAllByRole('row')
    .find((each) => each.querySelector('[data-option-name]')?.textContent === name);
  if (!row) throw new Error(`No row for ${name}`);
  return row;
}

/** The option names the table shows, in order. */
const shownNames = () =>
  [...document.querySelectorAll('[data-option-name]')].map((name) => name.textContent);

/** What a browser's drag carries, as far as the rows use it (jsdom has none of its own). */
const dataTransfer = {
  effectAllowed: 'none',
  dropEffect: 'none',
  setData: () => undefined,
  setDragImage: () => undefined,
};

/** Opens option `name`'s ⋯ menu and picks `item`. */
async function pick(user: ReturnType<typeof userEvent.setup>, name: string, item: string) {
  await user.click(screen.getByRole('button', { name: `More for ${name}` }));
  const menu = await screen.findByRole('menu');
  await user.click(within(menu).getByRole('menuitem', { name: item }));
}

const serverTrouble = "PaperStack's server had a problem or didn't answer. Try again in a moment.";

describe('renaming and recoloring an option', () => {
  it('opens an editing row from Rename with the name box and the 12 colors', async () => {
    const user = showPage();

    await pick(user, 'Legal', 'Rename');

    expect(screen.getByRole('textbox', { name: 'Option name' })).toHaveProperty('value', 'Legal');
    const colors = within(screen.getByRole('radiogroup', { name: 'Color' })).getAllByRole('radio');
    expect(colors).toHaveLength(12);
    expect(screen.getByRole('radio', { name: 'blue' }).getAttribute('aria-checked')).toBe('true');
  });

  it('saves a new name on Enter, sending only the name, and shows it in place', async () => {
    const user = showPage();

    await pick(user, 'HR', 'Rename');
    const box = screen.getByRole('textbox', { name: 'Option name' });
    await user.clear(box);
    await user.type(box, '  People {Enter}');

    await waitFor(() => {
      expect(shownNames()).toEqual(['Finance', 'Legal', 'People']);
    });
    expect(api.sent).toEqual([
      { method: 'PATCH', path: '/api/v1/fields/f1/options/o3', body: { name: 'People' } },
    ]);
  });

  it('saves a new color from Change color, sending only the color', async () => {
    const user = showPage();

    await pick(user, 'Finance', 'Change color');
    await user.click(screen.getByRole('radio', { name: 'purple' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(screen.queryByRole('textbox', { name: 'Option name' })).toBeNull();
    });
    expect(api.sent).toEqual([
      { method: 'PATCH', path: '/api/v1/fields/f1/options/o1', body: { color: 'purple' } },
    ]);
  });

  it('shows a taken name in the row and keeps it open', async () => {
    api.answer = {
      status: 409,
      body: {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'option_name_taken',
        detail: "An option named 'Finance' already exists.",
      },
    };
    const user = showPage();

    await pick(user, 'Legal', 'Rename');
    const box = screen.getByRole('textbox', { name: 'Option name' });
    await user.clear(box);
    await user.type(box, 'finance{Enter}');

    const note = await screen.findByRole('alert');
    expect(note.textContent).toBe("An option named 'Finance' already exists.");
    expect(note.closest('[role="row"]')).toBe(box.closest('[role="row"]'));
    expect(box).toHaveProperty('value', 'finance');
  });

  it('closes on Esc, sending nothing', async () => {
    const user = showPage();

    await pick(user, 'Legal', 'Rename');
    await user.type(screen.getByRole('textbox', { name: 'Option name' }), 'x{Escape}');

    expect(shownNames()).toEqual(['Finance', 'Legal', 'HR']);
    expect(api.sent).toEqual([]);
  });
});

describe('reordering options', () => {
  const disabled = (name: string) => screen.getByRole('button', { name }).hasAttribute('disabled');

  it('turns ↑ off on the first row and ↓ off on the last', () => {
    showPage();

    expect([disabled('Move Finance up'), disabled('Move Finance down')]).toEqual([true, false]);
    expect([disabled('Move HR up'), disabled('Move HR down')]).toEqual([false, true]);
  });

  it('moves up with ↑ in one request naming the option it now sits above', async () => {
    const user = showPage();

    await user.click(screen.getByRole('button', { name: 'Move HR up' }));

    expect(shownNames()).toEqual(['Finance', 'HR', 'Legal']);
    await waitFor(() => {
      expect(api.sent).toEqual([
        { method: 'PATCH', path: '/api/v1/fields/f1/options/o3', body: { before: 'o2' } },
      ]);
    });
  });

  it('moves down to the bottom with ↓ and `before: null`', async () => {
    const user = showPage();

    await user.click(screen.getByRole('button', { name: 'Move Legal down' }));

    expect(shownNames()).toEqual(['Finance', 'HR', 'Legal']);
    await waitFor(() => {
      expect(api.sent).toEqual([
        { method: 'PATCH', path: '/api/v1/fields/f1/options/o2', body: { before: null } },
      ]);
    });
  });

  it('drags an option by its grip onto another row, taking its place', async () => {
    showPage();

    fireEvent.dragStart(screen.getByLabelText('Drag to move HR'), { dataTransfer });
    fireEvent.dragOver(rowOf('Finance'), { dataTransfer });
    fireEvent.drop(rowOf('Finance'));

    expect(shownNames()).toEqual(['HR', 'Finance', 'Legal']);
    await waitFor(() => {
      expect(api.sent).toEqual([
        { method: 'PATCH', path: '/api/v1/fields/f1/options/o3', body: { before: 'o1' } },
      ]);
    });
  });

  it('puts the row back and shows the error in it when the save fails', async () => {
    api.answer = { status: 500, body: { code: 'internal_error' } };
    const user = showPage();

    await user.click(screen.getByRole('button', { name: 'Move Finance down' }));

    const note = await screen.findByRole('alert');
    expect(note.textContent).toBe(serverTrouble);
    expect(shownNames()).toEqual(['Finance', 'Legal', 'HR']);
    expect(note.closest('[role="row"]')).toBe(rowOf('Finance'));
  });
});

describe('removing an option', () => {
  it('removes an option no document has at once, without asking', async () => {
    const user = showPage();

    await pick(user, 'HR', 'Remove');

    expect(shownNames()).toEqual(['Finance', 'Legal']);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => {
      expect(api.sent).toEqual([
        { method: 'DELETE', path: '/api/v1/fields/f1/options/o3', body: undefined },
      ]);
    });
  });

  it('asks first for an option documents have, and Cancel sends nothing', async () => {
    const hr: OptionField = {
      ...department,
      options: [{ id: 'o3', name: 'HR', color: 'pink', documentCount: 12 }],
    };
    api.fields = [hr];
    const user = showPage(hr);

    await pick(user, 'HR', 'Remove');

    const confirm = await screen.findByRole('alertdialog');
    expect(confirm.textContent).toContain('Remove HR?12 documents have it.');
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });
    expect(shownNames()).toEqual(['HR']);
    expect(api.sent).toEqual([]);
  });

  it('says "1 document has it." for one, and Remove takes it away', async () => {
    const user = showPage();

    await pick(user, 'Legal', 'Remove');
    const confirm = await screen.findByRole('alertdialog');
    expect(confirm.textContent).toContain('Remove Legal?1 document has it.');
    await user.click(within(confirm).getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      expect(shownNames()).toEqual(['Finance', 'HR']);
    });
    expect(api.sent).toEqual([
      { method: 'DELETE', path: '/api/v1/fields/f1/options/o2', body: undefined },
    ]);
  });

  it('asks from the count of now, for an option chosen on a document since the page opened', async () => {
    api.fields = [
      {
        ...department,
        options: department.options.map((option) =>
          option.id === 'o3' ? { ...option, documentCount: 2 } : option,
        ),
      },
    ];
    const user = showPage();

    await pick(user, 'HR', 'Remove');

    const confirm = await screen.findByRole('alertdialog');
    expect(confirm.textContent).toContain('Remove HR?2 documents have it.');
    expect(api.sent).toEqual([]);
  });

  it('shows the count of now in the question, and removes at once when none have it now', async () => {
    api.fields = [
      {
        ...department,
        options: [
          { id: 'o1', name: 'Finance', color: 'green', documentCount: 5 },
          { id: 'o2', name: 'Legal', color: 'blue', documentCount: 0 },
          { id: 'o3', name: 'HR', color: 'pink', documentCount: 0 },
        ],
      },
    ];
    const user = showPage();

    await pick(user, 'Finance', 'Remove');
    const confirm = await screen.findByRole('alertdialog');
    expect(confirm.textContent).toContain('Remove Finance?5 documents have it.');
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    await pick(user, 'Legal', 'Remove');

    await waitFor(() => {
      expect(shownNames()).toEqual(['Finance', 'HR']);
    });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(api.sent).toEqual([
      { method: 'DELETE', path: '/api/v1/fields/f1/options/o2', body: undefined },
    ]);
  });

  it('puts the row back in its place and shows the error in it when the remove fails', async () => {
    api.answer = { status: 500, body: { code: 'internal_error' } };
    const user = showPage();

    await pick(user, 'HR', 'Remove');
    await pick(user, 'Finance', 'Remove');
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }),
    );

    await waitFor(() => {
      expect(shownNames()).toEqual(['Finance', 'Legal', 'HR']);
    });
    const notes = await screen.findAllByRole('alert');
    expect(notes.map((note) => note.textContent)).toEqual([
      `Not removed. ${serverTrouble}`,
      `Not removed. ${serverTrouble}`,
    ]);
    expect(notes[0]?.closest('[role="row"]')).toBe(rowOf('Finance'));
  });
});

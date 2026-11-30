// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useId } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Field, OptionField } from '@/field-list';
import type { FieldCondition } from '@/filter-address';
import { ConditionWalk, useConditionWalk } from './condition-walk';

const id = (n: number) => `0190a1b2-c3d4-7e5f-8a9b-0000000000${String(n).padStart(2, '0')}`;
const vendor: Field = { id: id(11), name: 'Vendor', type: 'text', documentCount: 1 };
const due: Field = { id: id(12), name: 'Due Date', type: 'date', documentCount: 1 };
const option = (n: number, name: string) => ({
  id: id(n),
  name,
  color: 'blue' as const,
  documentCount: 1,
});
const kind: OptionField = {
  id: id(13),
  name: 'Kind',
  type: 'select',
  documentCount: 1,
  options: [option(21, 'Invoice'), option(22, 'Receipt')],
};
const fields: Field[] = [vendor, due, kind];

afterEach(cleanup);

/**
 * A caller that is not the Documents filter: a button per field starting the walk on it, a button
 * changing `editing`'s value, and the walk. It is told what the walk hands back.
 */
function FakeCaller({
  editing,
  onDone,
  onLeave,
}: {
  editing?: FieldCondition;
  onDone: (condition: FieldCondition, editing: FieldCondition | undefined) => void;
  onLeave: (editing: FieldCondition | undefined) => void;
}) {
  const walk = useConditionWalk({ fields, onDone, onLeave, focus: () => undefined });
  const listId = useId();
  return (
    <>
      {!walk.at &&
        fields.map((field) => (
          <button
            key={field.id}
            type="button"
            onClick={() => {
              walk.start(field);
            }}
          >
            Start {field.name}
          </button>
        ))}
      {!walk.at && editing && (
        <button
          type="button"
          onClick={() => {
            walk.edit(editing, 'value');
          }}
        >
          Change value
        </button>
      )}
      <ConditionWalk walk={walk} listId={listId} me={undefined} users={[]} />
    </>
  );
}

function showWalk(editing?: FieldCondition) {
  const onDone = vi.fn<(condition: FieldCondition, editing: FieldCondition | undefined) => void>();
  const onLeave = vi.fn<(editing: FieldCondition | undefined) => void>();
  render(<FakeCaller editing={editing} onDone={onDone} onLeave={onLeave} />);
  return { user: userEvent.setup(), onDone, onLeave };
}

describe('the condition walk opened by any caller', () => {
  it('hands back a text condition: field, condition, then the typed value', async () => {
    const { user, onDone } = showWalk();

    await user.click(screen.getByRole('button', { name: 'Start Vendor' }));
    await user.click(screen.getByRole('option', { name: 'contains' }));
    await user.type(screen.getByRole('textbox', { name: 'Value' }), 'Acme');
    await user.click(screen.getByRole('button', { name: 'Add to filter' }));

    expect(onDone).toHaveBeenCalledExactlyOnceWith(
      { fieldId: vendor.id, condition: 'contains', value: 'Acme' },
      undefined,
    );
    expect(screen.queryByRole('form')).toBeNull();
    expect(screen.getByRole('button', { name: 'Start Vendor' })).toBeDefined();
  });

  it('hands back a date condition picked in the calendar', async () => {
    const { user, onDone } = showWalk();

    await user.click(screen.getByRole('button', { name: 'Start Due Date' }));
    await user.click(screen.getByRole('option', { name: 'after' }));
    await user.type(screen.getByRole('textbox', { name: 'Type a date' }), '2026-10-31{Enter}');
    await user.click(screen.getByRole('button', { name: 'Add to filter' }));

    expect(onDone).toHaveBeenCalledExactlyOnceWith(
      { fieldId: due.id, condition: 'after', value: '2026-10-31' },
      undefined,
    );
  });

  it('hands back an option condition ticked in the checklist', async () => {
    const { user, onDone } = showWalk();

    await user.click(screen.getByRole('button', { name: 'Start Kind' }));
    await user.click(screen.getByRole('option', { name: 'is any of' }));
    await user.click(screen.getByRole('option', { name: 'Invoice' }));
    await user.click(screen.getByRole('option', { name: 'Receipt' }));
    await user.click(screen.getByRole('button', { name: 'Add to filter' }));

    expect(onDone).toHaveBeenCalledExactlyOnceWith(
      { fieldId: kind.id, condition: 'any', value: `${id(21)},${id(22)}` },
      undefined,
    );
  });

  it('hands back a condition needing no value as soon as it is picked', async () => {
    const { user, onDone } = showWalk();

    await user.click(screen.getByRole('button', { name: 'Start Vendor' }));
    await user.click(screen.getByRole('option', { name: 'is empty' }));

    expect(onDone).toHaveBeenCalledExactlyOnceWith(
      { fieldId: vendor.id, condition: 'empty', value: undefined },
      undefined,
    );
  });

  it('changes a condition it was handed, handing back the new one with the old', async () => {
    const editing: FieldCondition = { fieldId: vendor.id, condition: 'contains', value: 'Acme' };
    const { user, onDone } = showWalk(editing);

    await user.click(screen.getByRole('button', { name: 'Change value' }));
    const value = screen.getByRole('textbox', { name: 'Value' });
    expect((value as HTMLInputElement).value).toBe('Acme');
    await user.clear(value);
    await user.type(value, 'Globex');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(onDone).toHaveBeenCalledExactlyOnceWith(
      { fieldId: vendor.id, condition: 'contains', value: 'Globex' },
      editing,
    );
  });

  it('tells the caller when it goes back past its first step, handing back nothing', async () => {
    const { user, onDone, onLeave } = showWalk();

    await user.click(screen.getByRole('button', { name: 'Start Vendor' }));
    await user.click(screen.getByRole('option', { name: 'contains' }));
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('listbox', { name: 'Conditions on Vendor' })).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Back' }));

    expect(onLeave).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Start Vendor' })).toBeDefined();
  });
});

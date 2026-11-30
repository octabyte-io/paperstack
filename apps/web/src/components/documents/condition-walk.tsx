'use client';

import { useState } from 'react';
import {
  ConditionOptions,
  DaysStep,
  OptionsStep,
  ValueStep,
} from '@/components/documents/condition-steps';
import { UsersStep } from '@/components/documents/users-step';
import {
  changedCondition,
  choiceOf,
  type ConditionChoice,
  conditionChoices,
  conditionFrom,
  takesValue,
  typedValues,
  type ValueChoice,
} from '@/condition-choices';
import type { Field } from '@/field-list';
import type { FieldCondition } from '@/filter-address';
import { conditionStepKey } from '@/tag-filter-field';
import type { ListedUser } from '@/user-list';

// The field → condition → value walk, on its own: whoever opens it (the Documents filter field,
// or any other menu) hands it the fields, the teammates and the current user, and takes back one
// finished condition. The walk never reads or changes a filter itself.

/**
 * How far a condition is built: its field picked, then the condition, before its value. Changing a
 * condition walks the same steps from it (`editing`), the value boxes starting from `start`.
 */
type WalkAt =
  | {
      field: Field;
      choice?: ValueChoice;
      editing?: FieldCondition;
      start?: readonly string[];
    }
  | undefined;

/** Whoever opens the walk: what it is handed, and what it is told. */
interface WalkCaller {
  /** The fields a condition can be on (changing a condition finds its field here). */
  fields: readonly Field[];
  /** Takes the finished condition: a new one, or `editing` changed into it. The walk is over. */
  onDone: (condition: FieldCondition, editing: FieldCondition | undefined) => void;
  /** The walk went back past its first step, while changing `editing` if any. The walk is over. */
  onLeave: (editing: FieldCondition | undefined) => void;
  /** Puts the focus where the condition list's keys arrive, as the walk comes back to that list. */
  focus: () => void;
}

/**
 * The walk's state and moves, for its caller to start (`start` on a field, `edit` a condition from
 * its condition or its value), to pass keys to while it lists conditions (`onKey`), and to `stop`.
 */
export function useConditionWalk({ fields, onDone, onLeave, focus }: WalkCaller) {
  const [at, setAt] = useState<WalkAt>();
  const [active, setActive] = useState(0);
  const to = (next: WalkAt, place = 0) => {
    setAt(next);
    setActive(place);
  };
  const done = (condition: FieldCondition, editing: FieldCondition | undefined) => {
    to(undefined);
    onDone(condition, editing);
  };
  const leave = (editing: FieldCondition | undefined) => {
    to(undefined);
    onLeave(editing);
  };
  /** Lists `field`'s conditions; changing `editing`, the one it has now is active. */
  const listConditions = (field: Field, editing?: FieldCondition) => {
    const now = editing ? choiceOf(field, editing) : undefined;
    const place = conditionChoices(field).findIndex((choice) => choice === now);
    to(editing ? { field, editing } : { field }, Math.max(0, place));
    focus();
  };
  const pick = (choice: ConditionChoice) => {
    if (!at) return;
    const { field, editing } = at;
    if (editing) {
      const changed = changedCondition(field, editing, choice);
      if (changed.kind === 'condition') done(changed.condition, editing);
      else if (takesValue(choice)) to({ field, choice, editing, start: changed.typed });
    } else if (takesValue(choice)) to({ field, choice });
    else {
      const made = conditionFrom(field, choice);
      if ('condition' in made) done(made.condition, undefined);
    }
  };
  return {
    at,
    active,
    setActive,
    pick,
    /** Hands back the condition the value step made. */
    finish: (condition: FieldCondition) => {
      done(condition, at?.editing);
    },
    /** Goes back one step: from a value to the conditions, from the conditions out of the walk. */
    back: () => {
      if (at?.choice) listConditions(at.field, at.editing);
      else leave(at?.editing);
    },
    /** Starts a new condition on `field`, listing its conditions. */
    start: (field: Field) => {
      to({ field });
    },
    /**
     * Starts changing `condition` from its `part`: its value step, else its conditions. False when
     * its field isn't among the fields.
     */
    edit: (condition: FieldCondition, part: 'condition' | 'value') => {
      const field = fields.find(({ id }) => id === condition.fieldId);
      if (!field) return false;
      const choice = choiceOf(field, condition);
      if (part === 'value' && choice && takesValue(choice)) {
        to({ field, choice, editing: condition, start: typedValues(condition) });
      } else listConditions(field, condition);
      return true;
    },
    /** Ends the walk without a condition or a word to the caller. */
    stop: () => {
      to(undefined);
    },
    /** What `key` does while the conditions are listed, `typed` in the caller's box; false if nothing. */
    onKey: (key: string, typed: string) => {
      if (!at || at.choice) return false;
      const choices = conditionChoices(at.field);
      const step = conditionStepKey(key, { typed, active, count: choices.length });
      if (step.kind === 'move') setActive(step.active);
      else if (step.kind === 'back') leave(at.editing);
      else if (step.kind === 'pick') {
        const choice = choices[step.active];
        if (choice) pick(choice);
      }
      return step.kind !== 'none';
    },
  };
}

/** The walk as its caller holds it. */
type ConditionWalkState = ReturnType<typeof useConditionWalk>;

/**
 * The value step of `choice` on `field`: a teammate search for users (offering `me` first and
 * naming the picked `users`), a checklist for options, the calendar for days, else value boxes
 * fitting the field's type.
 */
function ChoiceValueStep({
  choice,
  me,
  users,
  ...step
}: Omit<Parameters<typeof ValueStep>[0], 'choice'> & {
  choice: ValueChoice;
  me: ListedUser | undefined;
  users: readonly ListedUser[];
}) {
  const { takes } = choice;
  if (takes === 'users') return <UsersStep choice={choice} me={me} users={users} {...step} />;
  if (takes === 'options') return <OptionsStep choice={choice} {...step} />;
  if (takes === 'day' || takes === 'days')
    return <DaysStep choice={{ ...choice, takes }} {...step} />;
  return <ValueStep choice={{ ...choice, takes }} {...step} />;
}

/**
 * The step the `walk` is on: its field's conditions as a list (`listId`, each option `listId-n`),
 * then the value step fitting the condition, "Add to filter" (or "Save" when changing one); nothing
 * before a field is picked. `me` and `users` name teammates in a user field's value step.
 */
export function ConditionWalk({
  walk,
  listId,
  me,
  users,
}: {
  walk: ConditionWalkState;
  listId: string;
  me: ListedUser | undefined;
  users: readonly ListedUser[];
}) {
  const { at } = walk;
  if (!at) return null;
  if (at.choice) {
    return (
      <ChoiceValueStep
        key={at.choice.word}
        field={at.field}
        choice={at.choice}
        me={me}
        users={users}
        {...(at.start && { start: at.start })}
        {...(at.editing && { confirm: 'Save' })}
        onAdd={walk.finish}
        onBack={walk.back}
      />
    );
  }
  return (
    <ConditionOptions
      field={at.field}
      listId={listId}
      places={{
        first: 0,
        active: walk.active,
        optionId: (index) => `${listId}-${String(index)}`,
        onActive: walk.setActive,
      }}
      onPick={walk.pick}
      onBack={walk.back}
    />
  );
}

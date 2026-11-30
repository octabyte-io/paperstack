'use client';

import { X } from 'lucide-react';
import { useState } from 'react';
import { UserPicker } from '@/components/documents/user-picker';
import { UserChip } from '@/components/named-user';
import type { UserLine, ValueUser } from '@/field-values';
import type { ListedUser } from '@/user-list';
import { asValueUser, includesUser } from '@/user-values';

/** How many users a line shows before "+n more". */
const usersShownMax = 5;

/** What lets someone who may edit pick a line's users: who they are, and where the new list goes. */
interface Picking {
  /** The signed-in user, for "Me". */
  me: ListedUser | undefined;
  /** Hears the field's new full list of users, in order. */
  onChange: (users: readonly ValueUser[]) => void;
}

/** What the one-tap button claiming the field says: "Me" on an empty field, "Add me" on a many-user one without them. */
function claimLabel(line: UserLine, me: ListedUser | undefined) {
  const users = line.value ?? [];
  if (me === undefined || includesUser(users, me)) return undefined;
  if (users.length === 0) return 'Me';
  return line.field.allowMultiple ? 'Add me' : undefined;
}

/**
 * One user field's line of the Fields card: the field's name on the left, its users as solid chips
 * on the right, in stored order (a deactivated user greyed and marked). A long list shows the first
 * 5, then "+n more", which shows the rest in place. With `picking`, each chip has × to remove its user, a typing box follows the chips to pick
 * teammates (its drop-down opens under the line), and a one-tap "Me" claims an empty field ("Add
 * me" on a many-user field without the signed-in user).
 */
export function UserValueLine({
  line,
  picking,
}: {
  line: UserLine;
  picking?: Picking | undefined;
}) {
  const { field, value = [] } = line;
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? value : value.slice(0, usersShownMax);
  const more = value.length - shown.length;
  const me = picking?.me;
  const claim = claimLabel(line, me);
  const remove = (gone: ValueUser) => {
    picking?.onChange(value.filter((user) => user.id !== gone.id));
  };

  return (
    <div className="relative flex items-start justify-between gap-4 py-1.5">
      <dt className="shrink-0 py-0.5 text-ink-3">{field.name}</dt>
      <dd className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-1">
        {value.length > 0 && (
          <ul aria-label={field.name} className="flex min-w-0 flex-wrap justify-end gap-1">
            {shown.map((user) => (
              <li key={user.id} className="flex max-w-full min-w-0 items-center">
                <UserChip user={user} />
                {picking && (
                  <button
                    type="button"
                    aria-label={`Remove ${user.name}`}
                    title={`Remove ${user.name}`}
                    onClick={() => {
                      remove(user);
                    }}
                    className="grid size-6 shrink-0 place-items-center rounded-full text-ink-3 hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                  >
                    <X aria-hidden className="size-3.5" />
                  </button>
                )}
              </li>
            ))}
            {more > 0 && (
              <li>
                <button
                  type="button"
                  onClick={() => {
                    setExpanded(true);
                  }}
                  className="rounded-full px-2 py-0.5 text-ink-2 hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                >
                  +{more} more
                </button>
              </li>
            )}
          </ul>
        )}
        {picking && (
          <UserPicker
            field={field}
            on={value}
            me={me}
            onPick={picking.onChange}
            onRemoveLast={() => {
              const last = value.at(-1);
              if (last) remove(last);
            }}
          />
        )}
        {picking && me && claim && (
          <button
            type="button"
            onClick={() => {
              picking.onChange([...value, asValueUser(me)]);
            }}
            className="shrink-0 rounded-ctl px-1.5 py-0.5 text-xs font-medium text-accent hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            {claim}
          </button>
        )}
      </dd>
    </div>
  );
}

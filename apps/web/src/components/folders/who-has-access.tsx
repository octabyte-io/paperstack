'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Button } from '@paperstack/ui/components/button';
import { FloatingPanel } from '@paperstack/ui/components/floating-panel';
import { cn } from '@paperstack/ui/lib/cn';
import { LoaderCircle, ShieldCheck, Users } from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useId } from 'react';
import { AccessStrip } from '@/components/folders/access-strip';
import { AddPeople } from '@/components/folders/add-people';
import { LevelMenu } from '@/components/folders/level-menu';
import { AccessAnswers } from '@/components/access-toast';
import { useFolderAccess } from '@/components/folders/use-folder-access';
import { LearnMore } from '@/components/learn-more';
import { NamedUser } from '@/components/named-user';
import {
  everyoneElse,
  everyoneLabel,
  type FolderAccess,
  type FolderPerson,
  maxLevelIn,
  fromAboveNote,
  type Manager,
  roleLimit,
  type NameablePerson,
} from '@/folder-access';
import type { FolderNode } from '@/folder-tree';
import { learnMore } from '@/learn-more';
import type { FolderLevel } from '@/levels';

/** A solid card in the glass panel: the panel's frame is glass, what it holds is not. */
const card = 'rounded-panel border border-line bg-surface';

/**
 * The "Who has access" button beside an open folder's title (just the people icon on phones, still
 * named "Who has access"), and the floating panel it opens from the right, for `me`, who manages
 * the folder (only managers get it). They pick "Who can see it", add people at a level, change
 * each person's level from the menu at the end of their row and take them off from it, each change
 * saving at once with Undo. `children` places the button and, on a limited folder, the access strip
 * (whose Change opens the same panel) where the page wants them; without it only the button shows.
 */
export function WhoHasAccess({
  open,
  me,
  first,
  onShow,
  children = ({ button }) => button,
}: {
  open: FolderNode;
  me: Manager;
  /** Who has access as the page opened with it, for the strip until the panel reads it again. */
  first?: FolderAccess | undefined;
  /** Hears the panel opening, so the page can put away another side panel. */
  onShow?: () => void;
  children?: (parts: { button: ReactNode; strip: ReactNode }) => ReactNode;
}) {
  const state = useFolderAccess(open, me, first);
  const { name } = open.folder;
  const showPanel = () => {
    onShow?.();
    state.show();
  };
  const button = (
    <Button
      variant="ghost"
      aria-label="Who has access"
      className="max-md:size-10 max-md:px-0"
      onClick={showPanel}
    >
      <Users strokeWidth={1.75} />
      <span aria-hidden className="max-md:hidden">
        Who has access
      </span>
    </Button>
  );
  const strip = state.latest?.limited && (
    <AccessStrip access={state.latest} name={name} onOpen={showPanel} />
  );
  return (
    <>
      {children({ button, strip })}
      <FloatingPanel
        open={state.shown}
        onClose={state.hide}
        label={`Who has access to ${name}`}
        title="Who has access"
        closeLabel="Close who has access"
      >
        <div className="flex items-baseline justify-between gap-3 pt-3 pb-3">
          <h2 className="min-w-0 text-base leading-snug font-semibold break-words">{name}</h2>
          <LearnMore target={learnMore.folderAccess} />
        </div>
        {state.loaded.kind === 'loading' && (
          <p className="flex items-center gap-2 text-sm text-ink-3">
            <LoaderCircle aria-hidden className="size-4 animate-spin" /> Loading…
          </p>
        )}
        {state.loaded.kind === 'failed' && <Alert title={state.loaded.why} />}
        {state.loaded.kind === 'shown' && (
          <AccessView
            open={open}
            access={state.loaded.access}
            me={me}
            manage={{
              busy: state.busy,
              choose: state.choose,
              add: state.add,
              setLevel: state.setLevel,
              remove: state.remove,
            }}
          />
        )}
      </FloatingPanel>
      <AccessAnswers steps={state} />
    </>
  );
}

/** What a manager may do in the panel. */
interface Manage {
  busy: boolean;
  choose: (limited: boolean) => void;
  add: (user: NameablePerson['user'], level: FolderLevel) => void;
  setLevel: (person: FolderPerson, level: FolderLevel) => void;
  remove: (person: FolderPerson) => void;
}

/**
 * The panel's body once access is read: the choice (on an open folder, with what everyone else
 * gets), then the add line and the people named, each with their level menu, the Owner and Admins
 * summed up at the end, and the people whose level comes from a folder above.
 */
function AccessView({
  open,
  access,
  me,
  manage,
}: {
  open: FolderNode;
  access: FolderAccess;
  me: Manager;
  manage: Manage;
}) {
  const everyone = everyoneLabel(open);
  return (
    <div className="flex flex-col gap-4">
      <fieldset className={cn(card, 'p-1')} disabled={manage.busy}>
        <legend className="sr-only">Who can see it</legend>
        <p aria-hidden className="px-2.5 pt-1.5 pb-1 text-xs font-medium text-ink-3">
          Who can see it
        </p>
        {(
          [
            [false, everyone],
            [true, 'Only people with access'],
          ] as const
        ).map(([limited, label]) => (
          <label
            key={label}
            className={cn(
              'flex cursor-pointer items-center gap-2.5 rounded-ctl px-2.5 py-2 text-sm hover:bg-hover',
              access.limited === limited && 'font-medium',
            )}
          >
            <input
              type="radio"
              name="who-can-see"
              checked={access.limited === limited}
              onChange={() => {
                manage.choose(limited);
              }}
              className="size-4 accent-accent"
            />
            {label}
          </label>
        ))}
        <EveryoneElse access={access} me={me} />
      </fieldset>
      <section aria-label="People with access" className="flex flex-col gap-2">
        <AddPeople access={access} disabled={manage.busy} onAdd={manage.add} />
        <ul className={cn(card, 'divide-y divide-line')}>
          {access.people.length === 0 && (
            <li className="px-3 py-2.5 text-sm text-ink-3">No one is named yet.</li>
          )}
          {access.people.map((person) => (
            <PersonRow
              key={person.user.id}
              person={person}
              maxLevel={maxLevelIn(access, person.user.id)}
              isMe={person.user.id === me.userId}
              manage={manage}
            />
          ))}
          <li className="flex min-h-11 items-center gap-2 px-3 py-1.5 text-sm">
            <ShieldCheck aria-hidden strokeWidth={1.75} className="size-6 shrink-0 text-ink-3" />
            <span className="min-w-0 flex-1">Owner and Admins</span>
            <span className="shrink-0 px-2.5 text-ink-3">Every level, always</span>
          </li>
        </ul>
      </section>
      <FromAbove access={access} />
    </div>
  );
}

/**
 * On an open folder, what everyone not named here or above gets: "Everyone else: Can delete ·
 * default level", then where it is changed: a link to Organization settings for the Owner and
 * Admins, "set by Admins" for anyone else. Nothing on a limited folder.
 */
function EveryoneElse({ access, me }: { access: FolderAccess; me: Manager }) {
  const line = everyoneElse(access);
  if (line === undefined) return null;
  return (
    <p className="px-2.5 pt-1 pb-1.5 text-xs text-ink-3">
      {line} ·{' '}
      {me.seesEverything ? (
        <Link
          href="/settings/organization"
          className="text-accent underline-offset-2 hover:underline"
        >
          change in Settings
        </Link>
      ) : (
        'set by Admins'
      )}
    </p>
  );
}

/**
 * The people not named here whose level here comes from a folder higher up, read-only, each as
 * "Ali Khan · Can view · from Clients" (and "· role limits to …" past their role). Naming them on
 * this folder overrides it here. Nothing when no one gets a level from above.
 */
function FromAbove({ access }: { access: FolderAccess }) {
  const heading = useId();
  if (access.fromAbove.length === 0) return null;
  return (
    <section aria-labelledby={heading} className="flex flex-col gap-2">
      <h3 id={heading} className="px-1 text-xs font-medium text-ink-3">
        From folders above
      </h3>
      <ul className={cn(card, 'divide-y divide-line')}>
        {access.fromAbove.map((person) => {
          const limit = roleLimit(person.level, maxLevelIn(access, person.user.id));
          return (
            <li
              key={person.user.id}
              className="flex min-h-11 flex-wrap items-center gap-x-1.5 px-3 py-1.5 text-sm"
            >
              <NamedUser user={person.user} />
              <span className="text-xs text-ink-3">· {fromAboveNote(person)}</span>
              {limit && <span className="text-xs text-ink-3">· {limit}</span>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * One named person's row: their name (marked "· you" for the manager, and "· role limits to …" when
 * their saved level is above their role), then their level menu, which also removes them.
 */
function PersonRow({
  person,
  maxLevel,
  isMe,
  manage,
}: {
  person: FolderPerson;
  maxLevel: FolderLevel | undefined;
  isMe: boolean;
  manage: Manage;
}) {
  const limit = roleLimit(person.level, maxLevel);
  return (
    <li className="flex min-h-11 items-center gap-2 py-1.5 pr-1.5 pl-3">
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 text-sm">
        <NamedUser user={person.user} />
        {isMe && <span className="text-xs text-ink-3">· you</span>}
        {limit && <span className="text-xs text-ink-3">· {limit}</span>}
      </span>
      <LevelMenu
        level={person.level}
        maxLevel={maxLevel}
        label={`Level of ${person.user.name}`}
        disabled={manage.busy}
        onPick={(level) => {
          manage.setLevel(person, level);
        }}
        onRemove={() => {
          manage.remove(person);
        }}
      />
    </li>
  );
}

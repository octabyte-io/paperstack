'use client';

import { Button } from '@paperstack/ui/components/button';
import { InlineConfirm } from '@paperstack/ui/components/inline-confirm';
import { cn } from '@paperstack/ui/lib/cn';
import { Plus, ShieldCheck, Users } from 'lucide-react';
import { LevelMenu } from '@/components/folders/level-menu';
import { NamedUser } from '@/components/named-user';
import {
  type AccessOnDocument,
  type DocumentPerson,
  type DocumentUser,
  documentLevelChoices,
  type FolderSeer,
  followAgainLabel,
  type PersonAtLevel,
  gettingBackLine,
  idsOf,
  losingLine,
  peopleToOffer,
  seerOf,
} from '@/document-access';
import type { Manager } from '@/folder-access';
import { type FolderLevel, levelWords } from '@/levels';

/** A solid card in the glass panel: the panel's frame is glass, what it holds is not. */
export const accessCard = 'rounded-panel border border-line bg-surface text-sm';

/** The last row of each list: the Owner and Admins, who always have access. */
export function AlwaysRow() {
  return (
    <li className="flex min-h-10 items-center gap-2 px-3 py-1.5 text-ink-3">
      <ShieldCheck aria-hidden strokeWidth={1.75} className="size-5 shrink-0" />
      <span className="min-w-0 flex-1 text-xs">Owner and Admins always have access</span>
    </li>
  );
}

/** How a list of named people changes: each one's level, and taking them off. */
interface NamedChanges<Person = DocumentPerson> {
  busy: boolean;
  onLevel: (person: Person, level: FolderLevel) => void;
  onRemove: (person: Person) => void;
}

/**
 * The people named (or to be named) on the document, each with the level menu offering only the
 * levels the folder and their role allow, Remove at its bottom; then the Owner and Admins.
 */
function NamedList<Person extends PersonAtLevel>({
  access,
  people,
  me,
  busy,
  onLevel,
  onRemove,
  empty,
}: NamedChanges<Person> & {
  access: AccessOnDocument;
  people: readonly Person[];
  me: Manager;
  /** What the list says while it names nobody. */
  empty: string;
}) {
  return (
    <ul aria-label="People with access" className="divide-y divide-line">
      {people.length === 0 && <li className="px-3 py-2.5 text-ink-3">{empty}</li>}
      {people.map((person) => {
        const seer = seerOf(access, person.user.id);
        return (
          <li key={person.user.id} className="flex min-h-11 items-center gap-2 py-1 pr-1 pl-3">
            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5">
              <NamedUser user={person.user} />
              {person.user.id === me.userId && <span className="text-xs text-ink-3">· you</span>}
            </span>
            <LevelMenu
              level={person.level}
              {...(seer && { choices: documentLevelChoices(seer, access) })}
              label={`Level of ${person.user.name}`}
              disabled={busy}
              onPick={(level) => {
                onLevel(person, level);
              }}
              onRemove={() => {
                onRemove(person);
              }}
            />
          </li>
        );
      })}
      <AlwaysRow />
    </ul>
  );
}

/** "Add from Contracts": the folder's people not named yet, each with "+ Add". */
function OfferList({
  access,
  named,
  busy,
  onAdd,
}: {
  access: AccessOnDocument;
  named: readonly string[];
  busy: boolean;
  onAdd: (seer: FolderSeer) => void;
}) {
  const offered = peopleToOffer(access, named);
  if (offered.length === 0) return null;
  const from = access.folder.name ?? 'the organization';
  return (
    <div className="border-t border-line px-3 pt-2.5 pb-1.5">
      <p className="text-xs font-medium text-ink-2">Add from {from}</p>
      <ul aria-label={`Add from ${from}`}>
        {offered.map((seer) => (
          <li key={seer.user.id} className="flex min-h-10 items-center gap-2">
            <span className="min-w-0 flex-1">
              <NamedUser user={seer.user} />
              <span className="block pl-6.5 text-xs text-ink-3">
                Up to {levelWords[seer.maxLevel]}
              </span>
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              aria-label={`Add ${seer.user.name}`}
              onClick={() => {
                onAdd(seer);
              }}
            >
              <Plus aria-hidden />
              Add
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The card's top line on a limited document, or one about to be. */
function LimitedHeading({ text }: { text: string }) {
  return (
    <p className="flex min-h-10 items-center gap-2 border-b border-line px-3 py-2 font-medium">
      <Users aria-hidden className="size-4 shrink-0 text-accent" strokeWidth={1.75} />
      {text}
    </p>
  );
}

/**
 * "Limit to chosen people" before it takes effect: the people picked so far (nobody, or only `me`
 * for a Member), the folder's people to add, who will lose access, then Limit or Cancel.
 */
export function LimitDraftCard({
  access,
  title,
  draft,
  me,
  busy,
  onAdd,
  onLevel,
  onRemove,
  onCancel,
  onLimit,
}: {
  access: AccessOnDocument;
  title: string;
  draft: readonly PersonAtLevel[];
  me: Manager;
  busy: boolean;
  onAdd: (seer: FolderSeer) => void;
  onLevel: (user: DocumentUser, level: FolderLevel) => void;
  onRemove: (user: DocumentUser) => void;
  onCancel: () => void;
  onLimit: () => void;
}) {
  const named = idsOf(draft);
  const losing = losingLine(access, named, title);
  return (
    <div className={cn(accessCard, 'border-accent/40')}>
      <LimitedHeading text="Limit to chosen people" />
      <NamedList
        access={access}
        people={draft}
        me={me}
        busy={busy}
        empty="Nobody picked yet."
        onLevel={({ user }, level) => {
          onLevel(user, level);
        }}
        onRemove={({ user }) => {
          onRemove(user);
        }}
      />
      <OfferList access={access} named={named} busy={busy} onAdd={onAdd} />
      <div className="flex flex-col gap-2 border-t border-line px-3 py-2.5">
        {losing && (
          <p role="status" className="text-ink-2">
            {losing}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy} onClick={onLimit}>
            Limit
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * A limited document's card: the people named with their level menus, the folder's people to
 * add, and "Follow Contracts again", asked in place, naming who gets access back.
 */
export function DocumentLimitedCard({
  access,
  me,
  busy,
  onAdd,
  onLevel,
  onRemove,
  onFollow,
}: NamedChanges & {
  access: AccessOnDocument;
  me: Manager;
  onAdd: (seer: FolderSeer) => void;
  onFollow: () => void;
}) {
  const label = followAgainLabel(access.folder.name);
  return (
    <div className={cn(accessCard, 'border-accent/40')}>
      <LimitedHeading text="Limited to chosen people" />
      <NamedList
        access={access}
        people={access.people}
        me={me}
        busy={busy}
        empty="Nobody is named: only the Owner and Admins can see it."
        onLevel={onLevel}
        onRemove={onRemove}
      />
      <OfferList access={access} named={idsOf(access.people)} busy={busy} onAdd={onAdd} />
      <div className="border-t border-line p-2.5">
        <InlineConfirm
          label={label}
          question={`${label}?`}
          confirmLabel={`Yes, ${label.charAt(0).toLocaleLowerCase()}${label.slice(1)}`}
          backLabel="Keep limited"
          busy={busy}
          onConfirm={onFollow}
        >
          {gettingBackLine(access)}
        </InlineConfirm>
      </div>
    </div>
  );
}

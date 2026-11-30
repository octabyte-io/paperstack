'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Avatar } from '@paperstack/ui/components/avatar';
import { Button } from '@paperstack/ui/components/button';
import { cn } from '@paperstack/ui/lib/cn';
import { ChevronDown, FolderClosed, LoaderCircle, Users } from 'lucide-react';
import { useState } from 'react';
import {
  accessCard,
  AlwaysRow,
  DocumentLimitedCard,
  LimitDraftCard,
} from '@/components/documents/document-access-cards';
import {
  type AccessFollowers,
  useDocumentAccess,
} from '@/components/documents/use-document-access';
import { AccessAnswers } from '@/components/access-toast';
import { LearnMore } from '@/components/learn-more';
import { NamedUser } from '@/components/named-user';
import { type AccessOnDocument, followsLine, readOnlyLines } from '@/document-access';
import type { Document } from '@/document-list';
import { facesShown, type Manager } from '@/folder-access';
import { learnMore } from '@/learn-more';
import { levelWords } from '@/levels';

/**
 * The details panel's "Who has access", under Download. For `manager` (whose role may change a
 * document's access and who holds Manage access on it) it reads who has access and lets them
 * limit the document to chosen people, name them, change or remove each one and have it follow
 * its folder again, each change saving at once with Undo; changes reach the page through
 * `follow`. Anyone else is only told whether it follows its folder or is limited, and their own
 * level, never who else is named.
 */
export function DocumentAccessSection({
  document,
  manager,
  follow,
}: {
  document: Document;
  /** Who is signed in when they may change this document's access; none for anyone else. */
  manager: Manager | undefined;
  follow: AccessFollowers;
}) {
  return (
    <section aria-label="Who has access" className="mt-4">
      <div className="flex h-7 items-center justify-between gap-3">
        <h3 className="text-xs font-medium tracking-wide text-ink-3 uppercase">Who has access</h3>
        <LearnMore target={learnMore.documentAccess} />
      </div>
      {manager && document.level === 'manage' ? (
        <ManagedAccess document={document} me={manager} follow={follow} />
      ) : (
        <ReadOnlyAccess document={document} />
      )}
    </section>
  );
}

/** What someone without Manage access sees: the rule and their own level, nobody else. */
function ReadOnlyAccess({ document }: { document: Document }) {
  const [rule, own] = readOnlyLines(document);
  const Icon = document.limited ? Users : FolderClosed;
  return (
    <div className={cn(accessCard, 'mt-1 px-3 py-2.5')}>
      <p className="flex items-center gap-2">
        <Icon aria-hidden className="size-4 shrink-0 text-ink-3" strokeWidth={1.75} />
        {rule}
      </p>
      <p className="mt-1 text-xs text-ink-3">{own}</p>
    </div>
  );
}

/** The managed section: loading, why it couldn't load, or the card for the document's rule. */
function ManagedAccess({
  document,
  me,
  follow,
}: {
  document: Document;
  me: Manager;
  follow: AccessFollowers;
}) {
  const state = useDocumentAccess(document, me, follow);
  const { loaded } = state;
  return (
    <div className="mt-1 flex flex-col gap-2">
      {loaded.kind === 'loading' && (
        <p className="flex items-center gap-2 text-sm text-ink-3">
          <LoaderCircle aria-hidden className="size-4 animate-spin" /> Loading…
        </p>
      )}
      {loaded.kind === 'failed' && <Alert title={loaded.why} />}
      {loaded.kind === 'shown' &&
        (state.draft ? (
          <LimitDraftCard
            access={loaded.access}
            title={document.title}
            draft={state.draft}
            me={me}
            busy={state.busy}
            onAdd={state.draftAdd}
            onLevel={state.draftLevel}
            onRemove={state.draftRemove}
            onCancel={state.cancelLimit}
            onLimit={state.limit}
          />
        ) : loaded.access.limited ? (
          <DocumentLimitedCard
            access={loaded.access}
            me={me}
            busy={state.busy}
            onAdd={state.add}
            onLevel={state.setLevel}
            onRemove={state.remove}
            onFollow={state.followAgain}
          />
        ) : (
          <>
            <FollowsCard access={loaded.access} />
            <Button
              size="sm"
              className="self-start"
              disabled={state.busy}
              onClick={state.startLimit}
            >
              <Users aria-hidden strokeWidth={1.75} />
              Limit to chosen people
            </Button>
          </>
        ))}
      <AccessAnswers steps={state} />
    </div>
  );
}

/**
 * A document following its folder: one line, "Follows folder Contracts", with the folder's people
 * as faces; tapping it shows them, greyed (they come from the folder, not from this document),
 * each with what the folder gives them.
 */
function FollowsCard({ access }: { access: AccessOnDocument }) {
  const [open, setOpen] = useState(false);
  const people = access.folder.people;
  const { shown, more } = facesShown(people, 3);
  return (
    <div className={accessCard}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
        className="flex min-h-11 w-full items-center gap-2 rounded-panel px-3 py-2 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50"
      >
        <FolderClosed aria-hidden className="size-4 shrink-0 text-ink-3" strokeWidth={1.75} />
        <span className="min-w-0 flex-1">{followsLine(access.folder.name)}</span>
        <span aria-hidden className="flex items-center">
          {shown.map(({ user }) => (
            <span key={user.id} className="-ml-1 rounded-full ring-2 ring-surface first:ml-0">
              <Avatar name={user.name} size="sm" dimmed={user.deactivated} />
            </span>
          ))}
          {more > 0 && <span className="ml-1 text-xs text-ink-3">+{more}</span>}
        </span>
        <ChevronDown
          aria-hidden
          className={cn('size-4 shrink-0 text-ink-3 transition-transform', open && 'rotate-180')}
        />
      </button>
      {open && (
        <ul aria-label="The folder's people" className="divide-y divide-line border-t border-line">
          {people.map(({ user, maxLevel }) => (
            <li
              key={user.id}
              className="flex min-h-10 items-center gap-2 px-3 py-1.5 text-ink-3 opacity-80"
            >
              <span className="min-w-0 flex-1">
                <NamedUser user={user} />
              </span>
              <span className="shrink-0 text-xs">{levelWords[maxLevel]}</span>
            </li>
          ))}
          <AlwaysRow />
        </ul>
      )}
    </div>
  );
}

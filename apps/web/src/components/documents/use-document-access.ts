'use client';

import { useEffect, useRef, useState } from 'react';
import {
  readDocumentAccess,
  removeFromDocument,
  setDocumentLevel,
  setDocumentLimited,
} from '@/components/documents/document-access-api';
import { readDocument } from '@/components/documents/read-document';
import { type AccessStep, useAccessSteps } from '@/components/use-access-steps';
import {
  type AccessOnDocument,
  type DocumentAccessChange,
  type DocumentPerson,
  type DocumentUser,
  type FolderSeer,
  idsOf,
  ownDocumentLoss,
  type PersonAtLevel,
  restoredPeople,
  startingPeople,
} from '@/document-access';
import type { Document } from '@/document-list';
import type { Manager } from '@/folder-access';
import { type FolderLevel, levelWords } from '@/levels';

type Step = AccessStep<AccessOnDocument>;

/** What the section loaded: the document's access, or why it couldn't. */
type Loaded =
  | { kind: 'loading' }
  | { kind: 'shown'; access: AccessOnDocument }
  | { kind: 'failed'; why: string };

/** Where a change to a document's access shows: the document after it, or that it is gone. */
export interface AccessFollowers {
  /** Gets the document read again after a change, for its row, panel and "Limited" tag. */
  onSaved: (document: Document) => void;
  /** Hears that the signed-in person can't see the document any more after a change. */
  onLost: (document: Document) => void;
}

/**
 * The "Who has access" section's state for `document`, for `me`, who manages it: it reads who has
 * access at once. Limiting first opens a draft (`draft`, starting with nobody, or only `me` for a
 * Member) to add people to before it takes effect; every other change saves at once with a toast
 * and Undo (the reverse call). A change that locks `me` out asks first (`asking`) and has no Undo.
 * After each change the document is read again, so its row and panel follow, or leave when `me`
 * can't see it any more.
 */
export function useDocumentAccess(document: Document, me: Manager, follow: AccessFollowers) {
  const { id, title } = document;
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  const [draft, setDraft] = useState<PersonAtLevel[]>();
  const access = loaded.kind === 'shown' ? loaded.access : undefined;
  /** The access the last change answered with, for an Undo sent after it. */
  const latest = useRef<AccessOnDocument>(undefined);

  useEffect(() => {
    let current = true;
    void readDocumentAccess(id).then((outcome) => {
      if (!current) return;
      setLoaded(
        outcome.kind === 'done'
          ? { kind: 'shown', access: outcome.access }
          : { kind: 'failed', why: outcome.why },
      );
    });
    return () => {
      current = false;
    };
  }, [id]);

  /** Reads the document again: its row and panel follow, or it leaves when no longer seen. */
  const readDocumentAgain = () => {
    void readDocument(id).then(({ status, document: after }) => {
      if (after) follow.onSaved(after);
      else if (status === 404) follow.onLost(document);
    });
  };
  const steps = useAccessSteps<AccessOnDocument>((after) => {
    latest.current = after;
    setLoaded({ kind: 'shown', access: after });
    setDraft(undefined);
    readDocumentAgain();
  });

  const limitedLine = `Only the chosen people can see ${title} now.`;
  const limitStep = (people: readonly PersonAtLevel[]): Step => ({
    send: () => setDocumentLimited(id, true, people),
    line: limitedLine,
  });
  const followStep = (current: AccessOnDocument): Step => ({
    send: () => setDocumentLimited(id, false),
    line: `${title} follows ${current.folder.name ?? 'everyone in the organization'} again.`,
  });
  const levelStep = (user: DocumentUser, level: FolderLevel, line: string): Step => ({
    send: () => setDocumentLevel(id, user.id, level),
    line,
  });
  const removeStep = (user: DocumentUser): Step => ({
    send: () => removeFromDocument(id, user.id),
    line: `${user.name} can't see ${title} any more.`,
  });
  const levelLine = (user: DocumentUser, level: FolderLevel) =>
    `${user.name}: ${levelWords[level]} on ${title}.`;

  /** Runs `step` for `change`, asking first when it locks `me` out (then with no Undo). */
  const ask = (change: DocumentAccessChange, step: Step) => {
    const own = ownDocumentLoss(change, me, title);
    if (!own) {
      steps.run(step);
      return;
    }
    steps.ask({
      question: own.question,
      lines: [own.line],
      confirm: own.confirm,
      then: () => {
        steps.run({ ...step, undo: undefined });
      },
    });
  };

  return {
    loaded,
    busy: steps.busy,
    draft,
    /** Opens the draft of "Limit to chosen people": nobody, or only `me` at their level now. */
    startLimit: () => {
      if (access) setDraft(startingPeople(access, me, document.level));
    },
    cancelLimit: () => {
      setDraft(undefined);
    },
    /** Adds `seer` to the draft at the most they may get. */
    draftAdd: ({ user, maxLevel }: FolderSeer) => {
      setDraft((people) => [...(people ?? []), { user, level: maxLevel }]);
    },
    draftLevel: (user: DocumentUser, level: FolderLevel) => {
      setDraft((people) => people?.map((one) => (one.user.id === user.id ? { user, level } : one)));
    },
    draftRemove: (user: DocumentUser) => {
      setDraft((people) => people?.filter((one) => one.user.id !== user.id));
    },
    /** Limits the document to the draft's people, undone by following the folder again. */
    limit: () => {
      if (!access || !draft) return;
      ask(
        { kind: 'limit', starting: idsOf(draft) },
        { ...limitStep(draft), undo: followStep(access) },
      );
    },
    /**
     * Has the document follow its folder again, undone by limiting it to the same people at their
     * saved levels, leaving out anyone who lost the folder since.
     */
    followAgain: () => {
      if (!access) return;
      const before = access.people;
      steps.run({
        ...followStep(access),
        undo: {
          send: () =>
            setDocumentLimited(id, true, restoredPeople(before, latest.current ?? access)),
          line: limitedLine,
        },
      });
    },
    /** Names `seer` at the most they may get, undone by removing them. */
    add: ({ user, maxLevel }: FolderSeer) => {
      steps.run({
        ...levelStep(user, maxLevel, `${user.name} can see ${title} now.`),
        undo: removeStep(user),
      });
    },
    /** Changes `user`'s level, undone by sending back their saved level (capped live). */
    setLevel: ({ user, level: before, savedLevel }: DocumentPerson, level: FolderLevel) => {
      if (level === before) return;
      ask(
        { kind: 'level', userId: user.id, level },
        {
          ...levelStep(user, level, levelLine(user, level)),
          undo: levelStep(user, savedLevel, levelLine(user, before)),
        },
      );
    },
    /** Takes `user` off, undone by naming them again at their saved level (capped live). */
    remove: ({ user, level, savedLevel }: DocumentPerson) => {
      ask(
        { kind: 'remove', userId: user.id },
        { ...removeStep(user), undo: levelStep(user, savedLevel, levelLine(user, level)) },
      );
    },
    toast: steps.toast,
    undo: steps.undo,
    closeToast: steps.closeToast,
    asking: steps.asking,
    answer: steps.answer,
  };
}

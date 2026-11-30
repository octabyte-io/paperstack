'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  readAccess,
  removePerson,
  setLevel,
  setLimited,
} from '@/components/folders/folder-access-api';
import { type AccessStep, useAccessSteps } from '@/components/use-access-steps';
import {
  type AccessChange,
  alsoLosing,
  everyoneLabel,
  type FolderAccess,
  type FolderPerson,
  levelLine,
  type Manager,
  ownManageLoss,
} from '@/folder-access';
import type { FolderNode } from '@/folder-tree';
import type { FolderLevel } from '@/levels';

type Step = AccessStep<FolderAccess>;

/** What the panel loaded: the folder's access, or why it couldn't. */
type Loaded =
  { kind: 'loading' } | { kind: 'shown'; access: FolderAccess } | { kind: 'failed'; why: string };

/** Someone to name or change, by id and name. */
type Person = FolderPerson['user'];

/**
 * The "Who has access" panel's state for the open folder, for `me`, who manages it: `show()` opens
 * it and reads who has access (with who could be named). Each change saves at once and shows a
 * toast with Undo; one that also takes access away inside, or takes `me`'s own Manage access away,
 * asks first (`asking`). `latest` is the newest access known, starting from `first` (what the page
 * opened with), so the access strip follows each change.
 */
export function useFolderAccess(open: FolderNode, me: Manager, first?: FolderAccess) {
  const router = useRouter();
  const { id, name } = open.folder;
  const [shown, setShown] = useState(false);
  const [loaded, setLoadedOnly] = useState<Loaded>({ kind: 'loading' });
  const [latest, setLatest] = useState(first);
  const setLoaded = (next: Loaded) => {
    setLoadedOnly(next);
    if (next.kind === 'shown') setLatest(next.access);
  };
  const steps = useAccessSteps<FolderAccess>((access, step) => {
    setLoaded({ kind: 'shown', access });
    if (step.refreshes) router.refresh();
  });
  const { run } = steps;

  const show = () => {
    setShown(true);
    setLoaded({ kind: 'loading' });
    void readAccess(id).then((outcome) => {
      setLoaded(
        outcome.kind === 'done'
          ? { kind: 'shown', access: outcome.access }
          : { kind: 'failed', why: outcome.why },
      );
    });
  };

  const limitStep = (limited: boolean): Step => ({
    send: () => setLimited(id, limited),
    line: limited
      ? `Only people with access can see ${name} now.`
      : `${everyoneLabel(open)} can see ${name} now.`,
    refreshes: true,
  });
  const levelStep = (user: Person, level: FolderLevel): Step => ({
    send: () => setLevel(id, user.id, level),
    line: levelLine(user.name, level, name),
  });
  const removeStep = (user: Person, limited: boolean): Step => ({
    send: () => removePerson(id, user.id),
    line: limited
      ? `${user.name} can't see ${name} any more.`
      : `${user.name} is no longer named on ${name}.`,
  });
  const withUndo = (step: Step, undo: Step): Step => ({ ...step, undo });

  const access = loaded.kind === 'shown' ? loaded.access : undefined;

  /**
   * Runs `step` for `change`, asking first when it takes `me`'s own Manage access away (then with
   * no Undo, which they could no longer use, and the page following) or takes access away inside
   * (asking `inside`'s question; a level change never does).
   */
  const ask = (
    current: FolderAccess,
    change: AccessChange,
    step: Step,
    inside?: { question: string; confirm: string },
  ) => {
    const lines = inside ? alsoLosing(change, current) : [];
    const own = ownManageLoss(change, current, name, me);
    if (own)
      steps.ask({
        question: own.question,
        lines: [own.line, ...lines],
        confirm: own.confirm,
        then: () => {
          run({ ...step, undo: undefined, refreshes: true });
        },
      });
    else if (inside && lines.length > 0)
      steps.ask({
        ...inside,
        lines,
        then: () => {
          run(step);
        },
      });
    else run(step);
  };

  const choose = (limited: boolean) => {
    if (!access || access.limited === limited) return;
    const step = withUndo(limitStep(limited), limitStep(!limited));
    if (!limited) run(step);
    else ask(access, { kind: 'limit' }, step, { question: `Limit ${name}?`, confirm: 'Limit' });
  };
  const change = (user: Person, level: FolderLevel, before: FolderLevel | undefined) => {
    if (!access || level === before) return;
    const undo = before === undefined ? removeStep(user, access.limited) : levelStep(user, before);
    ask(access, { kind: 'level', user, level }, withUndo(levelStep(user, level), undo));
  };
  const remove = ({ user, level }: FolderPerson) => {
    if (!access) return;
    ask(
      access,
      { kind: 'remove', user },
      withUndo(removeStep(user, access.limited), levelStep(user, level)),
      { question: `Remove ${user.name}?`, confirm: 'Remove' },
    );
  };

  return {
    shown,
    show,
    hide: () => {
      setShown(false);
    },
    loaded,
    latest,
    busy: steps.busy,
    choose,
    /** Names `user` at `level`. */
    add: (user: Person, level: FolderLevel) => {
      change(user, level, undefined);
    },
    /** Changes named `person`'s level to `level`. */
    setLevel: (person: FolderPerson, level: FolderLevel) => {
      change(person.user, level, person.level);
    },
    remove,
    toast: steps.toast,
    undo: steps.undo,
    closeToast: steps.closeToast,
    asking: steps.asking,
    answer: steps.answer,
  };
}

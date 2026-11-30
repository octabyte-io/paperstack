import { andList } from './and-list';
import type { components } from '@/lib/api/schema.gen';

/** A document in the trash, as the api lists it. */
export type TrashedDocument = components['schemas']['TrashedDocument'];
/** One page of the trash, newest-trashed first. */
export type TrashPage = components['schemas']['TrashPage'];

const day = 86_400_000;

/** At this many days left or fewer, a trashed document's days left show in the warning colour. */
const soonDays = 7;

/**
 * How long a trashed document has before it is deleted for good (`deletedForGoodAt`, from the api),
 * counted from `now` in whole days, a part of a day counting as one: its label, and whether it is
 * `soon` enough to warn.
 */
export function daysLeft(deletedForGoodAt: string, now: Date): { label: string; soon: boolean } {
  const days = Math.ceil((new Date(deletedForGoodAt).getTime() - now.getTime()) / day);
  if (days <= 0) return { label: 'Deleted for good today', soon: true };
  return { label: `${String(days)} ${days === 1 ? 'day' : 'days'} left`, soon: days <= soonDays };
}

/** What a Delete for good or Empty trash asks about: one trashed document, or all of them. */
export type DeleteForGoodTarget = { kind: 'one'; title: string } | { kind: 'all' };

/** The words of the confirm box that asks before deleting for good or emptying the trash. */
export function deleteForGoodConfirm(target: DeleteForGoodTarget): {
  question: string;
  description: string;
  confirmLabel: string;
} {
  if (target.kind === 'one') {
    return {
      question: `Delete “${target.title}” for good?`,
      description: "It can't be restored afterwards, and its file is removed too.",
      confirmLabel: 'Delete for good',
    };
  }
  return {
    question: 'Empty the trash?',
    description:
      "Everything in the trash now is deleted for good, with its files. It can't be restored afterwards.",
    confirmLabel: 'Empty trash',
  };
}

/**
 * The words of the confirm box that asks before restoring a document left to the Owner and Admins:
 * its folder is gone, so it lands at the top. There everyone in the organization can see it, unless
 * it is limited (`peopleWithAccess` from the api): then only the people named on it, as listed (a
 * deactivated one marked so), or the Owner and Admins alone when it names nobody.
 */
export function restoreToTopConfirm({
  title,
  peopleWithAccess,
}: Pick<TrashedDocument, 'title' | 'peopleWithAccess'>): {
  question: string;
  description: string;
  confirmLabel: string;
} {
  const named = peopleWithAccess?.map(({ name, deactivated }) =>
    deactivated ? `${name} (deactivated)` : name,
  );
  return {
    question: `Restore “${title}” to the top?`,
    description: named
      ? `Only the people with access to this document will see it: ${
          named.length === 0 ? 'the Owner and Admins' : andList(named)
        }.`
      : 'Everyone in the organization will be able to see this.',
    confirmLabel: 'Restore',
  };
}

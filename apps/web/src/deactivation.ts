import type { ActionNote } from './action-note';
import { Problem, troubleText, notAllowedText } from './form-problem';
import { isDeactivated, type Membership, MembershipRow } from './team-list';

/** Why someone can't be deactivated, worded once for both their panel and the api's refusal. */
const cannotDeactivate = {
  owner: "The owner can't be deactivated.",
  yourself: "You can't deactivate yourself.",
} as const;

/**
 * What a person's panel offers about deactivating them: Deactivate…, a reason it's missing,
 * Reactivate for someone deactivated, or nothing.
 */
export type DeactivateOffer =
  { kind: 'offer' } | { kind: 'why'; text: string } | { kind: 'reactivate' } | { kind: 'none' };

/**
 * What `membership`'s panel offers about deactivating them, for someone who may deactivate people
 * (`canDeactivate`, from `team.deactivate`) or not. The Owner and yourself can't be deactivated, and
 * the panel says why; someone already deactivated gets Reactivate. Display only: the api decides.
 */
export function deactivateOffer(
  membership: Membership,
  { isYou, canDeactivate }: { isYou: boolean; canDeactivate: boolean },
): DeactivateOffer {
  if (!canDeactivate) return { kind: 'none' };
  if (isDeactivated(membership)) return { kind: 'reactivate' };
  if (membership.role === 'owner') return { kind: 'why', text: cannotDeactivate.owner };
  if (isYou) return { kind: 'why', text: cannotDeactivate.yourself };
  return { kind: 'offer' };
}

/** The words of Deactivate's in-panel confirm: its button, the question, what happens, both answers. */
interface DeactivateConfirm {
  ask: string;
  question: string;
  lines: string[];
  confirm: string;
  back: string;
}

/** Deactivate's in-panel confirm for the person called `name`. */
export function deactivateConfirm(name: string): DeactivateConfirm {
  return {
    ask: 'Deactivate…',
    question: `Deactivate ${name}?`,
    lines: [
      "They're signed out at once, on every device.",
      'Their documents stay, and invites they sent keep working.',
      'You can reactivate them later with the same role.',
    ],
    confirm: 'Deactivate',
    back: 'Keep active',
  };
}

/**
 * What the panel shows after asking to deactivate or reactivate someone (`Done` names which): the
 * person's new row with a note, or only a note.
 */
type SwitchOutcome<Done extends string> =
  | { kind: Done; membership: Membership; note: ActionNote }
  | { kind: 'gone' | 'failed'; note: ActionNote };

/** What the panel shows after asking to deactivate someone. */
export type DeactivateOutcome = SwitchOutcome<'deactivated'>;

/** What the panel shows after asking to reactivate someone. */
export type ReactivateOutcome = SwitchOutcome<'reactivated'>;

/** Web's own wording for each refusal; the person stays as they were. */
const refusals = new Map<string, string>([
  ['owner_protected', cannotDeactivate.owner],
  ['own_membership', cannotDeactivate.yourself],
  ['not_allowed', notAllowedText],
]);

/**
 * Turns the answer to `POST /api/v1/memberships/:id/deactivate` (its status and body; status 0
 * when the api didn't answer) into what the panel shows: the person's new row and a note naming
 * them, or a note saying why nothing changed. A person no longer on the team calls for a fresh list.
 */
export function deactivateOutcome(status: number, body: unknown): DeactivateOutcome {
  return switchOutcome(status, body, {
    done: 'deactivated',
    note: (name) => ({
      title: `${name} is deactivated`,
      text: "They were signed out and can't sign in. Their documents stay.",
    }),
    failed: 'Not deactivated',
  });
}

/**
 * Turns the answer to `POST /api/v1/memberships/:id/reactivate` into what the panel shows, as
 * {@link deactivateOutcome} does: the person's row, active again, with a note, or why not.
 */
export function reactivateOutcome(status: number, body: unknown): ReactivateOutcome {
  return switchOutcome(status, body, {
    done: 'reactivated',
    note: (name) => ({
      title: `${name} is active again`,
      text: 'They can sign in with the same password and get the same role.',
    }),
    failed: 'Not reactivated',
  });
}

/** The shared reading of a deactivate or reactivate answer; `words` gives each its wording. */
function switchOutcome<Done extends string>(
  status: number,
  body: unknown,
  words: {
    done: Done;
    note: (name: string) => { title: string; text: string };
    failed: string;
  },
): SwitchOutcome<Done> {
  const answered = MembershipRow.safeParse(body);
  if (status === 200 && answered.success) {
    const membership = answered.data;
    return {
      kind: words.done,
      membership,
      note: { tone: 'success', ...words.note(membership.name) },
    };
  }
  const code = Problem.safeParse(body).data?.code ?? '';
  if (code === 'membership_not_found') {
    return {
      kind: 'gone',
      note: {
        tone: 'info',
        title: "They're no longer on the team",
        text: 'The list is now up to date.',
      },
    };
  }
  return {
    kind: 'failed',
    note: {
      tone: 'danger',
      title: words.failed,
      text: refusals.get(code) ?? troubleText(body),
    },
  };
}

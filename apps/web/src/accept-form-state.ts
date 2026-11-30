import type { paths } from '@/lib/api/schema.gen';
import { type Banner, fieldsNeedFixing, Problem, tryAgainIn, troubleBanner } from './form-problem';
import type { SignedIn } from './signed-in';

/** What `POST /api/v1/invites/lookup` answers for a live link. */
export type InviteLookup =
  paths['/api/v1/invites/lookup']['post']['responses'][200]['content']['application/json'];

/** What `POST /api/v1/invites/accept` takes, from the api's generated types. */
type AcceptBody =
  paths['/api/v1/invites/accept']['post']['requestBody']['content']['application/json'];

/** The fields the person fills in (the token comes from the link). */
type AcceptField = Exclude<keyof AcceptBody, 'token'>;

/** What looking up the link found. */
export type LookupOutcome =
  { kind: 'found'; invite: InviteLookup } | { kind: 'dead' } | { kind: 'trouble'; banner: Banner };

/** The server had a problem, didn't answer, or refused too many requests (`body`, its answer). */
const serverTrouble = (body?: unknown) => troubleBanner("Joining didn't work", body);

const tooManyTries = (retryAfter: string | null): Banner => ({
  tone: 'warning',
  title: 'Too many tries',
  text: tryAgainIn(retryAfter),
});

/**
 * Turns the body of a failed lookup (`undefined` when the api didn't answer) and its `Retry-After`
 * header into what the page shows.
 */
export function lookupProblemToOutcome(body: unknown, retryAfter: string | null): LookupOutcome {
  const code = Problem.safeParse(body).data?.code;
  if (code === 'invite_link_dead') return { kind: 'dead' };
  if (code === 'too_many_attempts') return { kind: 'trouble', banner: tooManyTries(retryAfter) };
  return { kind: 'trouble', banner: serverTrouble(body) };
}

/** What the accept form leads to after a failed attempt. */
export type AcceptFormState =
  | { kind: 'fix'; fieldErrors: Partial<Record<AcceptField, string>>; banner?: Banner }
  | { kind: 'dead' }
  | { kind: 'already-on-team' }
  | { kind: 'deactivated-on-team' };

const acceptFields: Record<AcceptField, true> = { name: true, password: true };

function isAcceptField(field: string): field is AcceptField {
  return Object.hasOwn(acceptFields, field);
}

/**
 * Turns the body of a failed `POST /api/v1/invites/accept` (`undefined` when the api didn't answer)
 * and its `Retry-After` header into what the form shows. Each bad field gets the api's message (the
 * password rules are worded there); a refused token means the link can't work.
 */
export function acceptProblemToFormState(
  body: unknown,
  retryAfter: string | null,
): AcceptFormState {
  const parsed = Problem.safeParse(body);
  if (!parsed.success) return { kind: 'fix', fieldErrors: {}, banner: serverTrouble() };
  const { code, errors = [] } = parsed.data;
  switch (code) {
    case 'validation_failed': {
      if (errors.some(({ field }) => field === 'token')) return { kind: 'dead' };
      const fieldErrors: Partial<Record<AcceptField, string>> = {};
      for (const { field, message } of errors) {
        if (isAcceptField(field)) fieldErrors[field] ??= message;
      }
      const count = Object.keys(fieldErrors).length;
      return {
        kind: 'fix',
        fieldErrors,
        banner: count > 0 ? { title: fieldsNeedFixing(count) } : serverTrouble(),
      };
    }
    case 'invite_link_dead':
      return { kind: 'dead' };
    case 'already_on_team':
      return { kind: 'already-on-team' };
    // Signing in can't work for them, so there is nothing to offer but who to ask.
    case 'already_on_team_deactivated':
      return { kind: 'deactivated-on-team' };
    case 'too_many_attempts':
      return { kind: 'fix', fieldErrors: {}, banner: tooManyTries(retryAfter) };
    default:
      return { kind: 'fix', fieldErrors: {}, banner: serverTrouble(body) };
  }
}

/** What the invite page shows. */
export type InviteScreen =
  | { kind: 'checking' }
  | { kind: 'dead' }
  | { kind: 'trouble'; banner: Banner }
  | { kind: 'already-on-team'; email: string }
  | { kind: 'deactivated-on-team' }
  /** `signedInAs`: the name of whoever is signed in on this browser, who joining signs out. */
  | { kind: 'form'; invite: InviteLookup; signedInAs?: string };

/**
 * Which screen the invite page shows: while the lookup runs, for what it found, and after a failed
 * accept (`accepted`). Anyone signed in is someone else, since the invited person has no account yet.
 */
export function inviteScreen(
  lookup: LookupOutcome | 'checking',
  signedIn: SignedIn | undefined,
  accepted?: AcceptFormState,
): InviteScreen {
  if (lookup === 'checking') return { kind: 'checking' };
  if (lookup.kind !== 'found' || accepted?.kind === 'dead') {
    return lookup.kind === 'trouble' ? lookup : { kind: 'dead' };
  }
  if (accepted?.kind === 'already-on-team') {
    return { kind: 'already-on-team', email: lookup.invite.email };
  }
  if (accepted?.kind === 'deactivated-on-team') return accepted;
  return {
    kind: 'form',
    invite: lookup.invite,
    ...(signedIn && { signedInAs: signedIn.user.name }),
  };
}

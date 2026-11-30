import type { CalendarDay } from '@paperstack/ui/components/calendar';
import { z } from 'zod';
import type { components } from '@/lib/api/schema.gen';
import { highestFirst, roleFacts } from '@/roles';
import type { Action, SignedIn } from '@/signed-in';
import { formatMoment } from '@/time-format';

// Access tokens as the web shows them (see the glossary's Access token and Scope): the scope
// checklist, the expiry choices, and how a token's row words its state. What a role may pick is
// still decided by the api; the web only greys out what it would refuse.

/** One access token as its lists show it; never the token itself. */
export type AccessToken = components['schemas']['AccessToken'];

/** One page of the person's own access tokens, newest made first. */
export type AccessTokenPage = components['schemas']['AccessTokenPage'];

/** A token just made: as listed, plus the token itself, which is only ever shown once. */
export type NewAccessToken = components['schemas']['NewAccessToken'];

/** What a token may be used for. */
export type Scope = components['schemas']['AccessTokenScope'];

/** How far a scope reaches: it only sees, it changes things, or it does what can't be undone. */
export type ScopeReach = 'see' | 'change' | 'undone';

/** How the checklist shows one scope, how far it reaches, and the actions that let a role pick it. */
interface ScopeFacts {
  scope: Scope;
  /** What a token with it may do, in plain words. */
  words: string;
  reach: ScopeReach;
  /** What a role without it can't do, after "can't". */
  cannot: string;
  actions: readonly Action[];
}

/** Every scope, in the api's order, as the checklist lists them. */
const scopeFacts: readonly ScopeFacts[] = [
  {
    scope: 'documents:read',
    words: 'See and download documents',
    reach: 'see',
    cannot: 'see documents',
    actions: ['documents.view', 'documents.download', 'organization.export'],
  },
  {
    scope: 'documents:write',
    words: 'Upload, change and delete documents',
    reach: 'change',
    cannot: 'change documents',
    actions: ['documents.upload', 'documents.edit', 'documents.delete'],
  },
  {
    scope: 'folders:write',
    words: 'Make, change and delete folders',
    reach: 'change',
    cannot: 'manage folders',
    actions: ['folders.manage', 'folders.delete'],
  },
  {
    scope: 'tags:write',
    words: 'Make and change tags',
    reach: 'change',
    cannot: 'manage tags',
    actions: ['tags.create', 'tags.manage'],
  },
  {
    scope: 'fields:write',
    words: 'Make and change fields',
    reach: 'change',
    cannot: 'manage fields',
    actions: ['fields.manage'],
  },
  {
    scope: 'access:write',
    words: 'Change who can see folders and documents',
    reach: 'change',
    cannot: 'change who has access',
    actions: ['documents.manageAccess', 'folders.manageAccess'],
  },
  {
    scope: 'trash:delete',
    words: 'Delete documents in the trash for good',
    reach: 'undone',
    cannot: 'delete documents for good',
    actions: ['trash.deleteForGood'],
  },
  {
    scope: 'team:read',
    words: 'See the team and invites',
    reach: 'see',
    cannot: 'see the team',
    actions: ['team.view'],
  },
  {
    scope: 'audit:read',
    words: 'See the audit log',
    reach: 'see',
    cannot: 'see the audit log',
    actions: ['audit.view'],
  },
];

/** A token as the api answers it (a rename), checked like problems are. */
const AccessTokenAnswer: z.ZodType<AccessToken> = z.looseObject({
  id: z.string(),
  name: z.string(),
  hint: z.string(),
  scopes: z.array(z.enum(scopeFacts.map(({ scope }) => scope) as [Scope, ...Scope[]])),
  createdAt: z.string(),
  expiresAt: z.string(),
  lastUsedAt: z.string().nullable(),
  lastUsedIp: z.string().nullable(),
  lastUsedProgram: z.string().nullable(),
  status: z.enum(['working', 'expired', 'revoked']),
  revokedAt: z.string().nullable(),
  revokedBy: z.object({ name: z.string(), role: z.enum(highestFirst) }).nullable(),
});

/** The token an api answer's `body` holds, or none when it isn't one. */
export const accessTokenIn = (body: unknown): AccessToken | undefined =>
  AccessTokenAnswer.safeParse(body).data;

/** What a token with `scope` may do, in plain words: "See and download documents". */
export function scopeWords(scope: Scope): string {
  return scopeFacts.find((facts) => facts.scope === scope)?.words ?? scope;
}

/** How far `scope` reaches: `trash:delete` can't be undone, `documents:write` changes things. */
export function scopeReach(scope: Scope): ScopeReach {
  return scopeFacts.find((facts) => facts.scope === scope)?.reach ?? 'see';
}

/** One line of the scope checklist: greyed with `blocked` (why) when the role can't pick it. */
export interface ScopeChoice {
  scope: Scope;
  words: string;
  blocked?: string;
}

/**
 * The scope checklist for the signed-in person: a scope is pickable when their role holds at least
 * one of its actions (a Viewer only `documents:read`); the others carry the reason they are greyed.
 */
export function scopeChoices(signedIn: SignedIn): ScopeChoice[] {
  const role = roleFacts(signedIn.membership.role).name;
  return scopeFacts.map(({ scope, words, cannot, actions }) =>
    actions.some((action) => signedIn.can.includes(action))
      ? { scope, words }
      : { scope, words, blocked: `Your role (${role}) can't ${cannot}.` },
  );
}

/** How long a new token lasts: a number of days, or a day of the person's own. */
export type ExpiryChoice = 7 | 30 | 60 | 90 | 365 | 'custom';

/** The expiry chips, in order. There is no "never". */
export const expiryChoices: readonly { value: ExpiryChoice; label: string }[] = [
  { value: 7, label: '7 days' },
  { value: 30, label: '30 days' },
  { value: 60, label: '60 days' },
  { value: 90, label: '90 days' },
  { value: 365, label: '1 year' },
  { value: 'custom', label: 'Custom date' },
];

/** The chip a new token starts on. */
export const firstExpiry: ExpiryChoice = 30;

const dayMs = 24 * 60 * 60 * 1000;

/** The last moment of `day` in the browser's time zone. */
function endOfDay({ year, month, day }: CalendarDay): Date {
  return new Date(year, month - 1, day, 23, 59, 59, 999);
}

const dayOf = (date: Date): CalendarDay => ({
  year: date.getFullYear(),
  month: date.getMonth() + 1,
  day: date.getDate(),
});

/**
 * The last day a custom expiry may be, seen from `now`: the latest day whose end (in the browser's
 * time zone) is at most 365 days away, as the api allows.
 */
function lastCustomDay(now: Date): CalendarDay {
  const limit = now.getTime() + 365 * dayMs;
  const day = new Date(limit);
  while (endOfDay(dayOf(day)).getTime() > limit) day.setDate(day.getDate() - 1);
  return dayOf(day);
}

/** What the api is sent for a token's expiry. */
export type Expiry = { days: 7 | 30 | 60 | 90 | 365 } | { until: string };

/**
 * The expiry chosen and when the token ends, seen from `now`; for a custom date, a reason instead
 * when no day is picked or the day is out of reach (today up to {@link lastCustomDay}).
 */
export function expiryOf(
  choice: ExpiryChoice,
  customDay: CalendarDay | null,
  now: Date,
): { expiry: Expiry; endsAt: Date } | { problem: string } {
  if (choice !== 'custom') {
    return { expiry: { days: choice }, endsAt: new Date(now.getTime() + choice * dayMs) };
  }
  if (customDay === null) return { problem: 'Pick the day the token ends.' };
  const endsAt = endOfDay(customDay);
  if (endsAt.getTime() <= now.getTime()) return { problem: 'Pick a day from today on.' };
  if (endsAt.getTime() > endOfDay(lastCustomDay(now)).getTime()) {
    return { problem: 'Pick a day at most a year away.' };
  }
  return { expiry: { until: endsAt.toISOString() }, endsAt };
}

/** A token's hint as shown: `pst_…a1b2`. */
export const shownHint = (token: Pick<AccessToken, 'hint'>) => `pst_…${token.hint}`;

/** A token's ending in its last 7 days, while it still works. */
export function endingSoon(token: AccessToken, now: Date): boolean {
  if (token.status !== 'working') return false;
  return new Date(token.expiresAt).getTime() - now.getTime() <= 7 * dayMs;
}

/** A day in the viewer's locale and time zone, such as "Oct 19, 2026". */
export function shownDay(at: string | Date, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(at));
}

/** A moment in the viewer's locale and time zone, such as "Oct 19, 2026, 11:59 PM". */
export const shownMoment = (at: string | Date, locale?: string): string =>
  formatMoment(at, new Date(at), { locale }).full;

/**
 * Why an ended token stopped: "Expired on <day>" or "Revoked by <name> (<role>) on <day>";
 * `undefined` while it works.
 */
export function endedReason(token: AccessToken, locale?: string): string | undefined {
  if (token.status === 'expired') return `Expired on ${shownDay(token.expiresAt, locale)}`;
  if (token.status !== 'revoked') return undefined;
  const on = shownDay(token.revokedAt ?? token.expiresAt, locale);
  if (!token.revokedBy) return `Revoked on ${on}`;
  const { name, role } = token.revokedBy;
  return `Revoked by ${name} (${roleFacts(role).name}) on ${on}`;
}

/** A ready-to-paste `curl` call listing documents with `token`, on the address `origin`. */
export function curlExample(origin: string, token: string): string {
  return `curl -H "Authorization: Bearer ${token}" ${origin}/api/v1/documents`;
}

/** A just-made token as its list shows it: the token itself left out. */
export function listedToken(made: NewAccessToken): AccessToken {
  const listed: Partial<NewAccessToken> = { ...made };
  delete listed.token;
  return listed as AccessToken;
}

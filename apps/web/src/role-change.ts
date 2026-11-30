import type { Client } from 'openapi-fetch';
import { createApiClient } from '@/lib/api/client';
import type { paths } from '@/lib/api/schema.gen';
import { Problem, notAllowedText, troubleText } from '@/form-problem';
import { type GivableRole, isHigher, losesWhenLowered, type Role, roleChoice } from '@/roles';

/** What picking `to` for someone does first: nothing, send at once, or ask before lowering. */
export type RoleChangeStep =
  | { kind: 'none' }
  | { kind: 'send' }
  | {
      kind: 'confirm';
      question: string;
      /** The line above the list of what they lose. */
      lead: string;
      loses: string[];
      confirmLabel: string;
    };

/**
 * What picking role `to` for `name` (now `from`) does first. Raising (higher in Owner > Admin >
 * Member > Viewer) sends at once; lowering first asks, listing what they will lose. Display
 * wording only: what anyone may do is always decided by the api.
 */
export function roleChangeStep(name: string, from: Role, to: GivableRole): RoleChangeStep {
  if (from === to) return { kind: 'none' };
  if (isHigher(to, from)) return { kind: 'send' };
  const toName = roleChoice(to).name;
  const firstName = name.split(' ')[0] ?? name;
  return {
    kind: 'confirm',
    question: `Make ${name} a ${toName}?`,
    lead: `${firstName} will no longer be able to:`,
    loses: losesWhenLowered(from, to),
    confirmLabel: `Make ${toName}`,
  };
}

/** How a role change ended: the role they now have, or why it wasn't changed. */
export type RoleChangeOutcome =
  { kind: 'changed'; role: Role } | { kind: 'failed'; message: string };

const messages = new Map<string, string>([
  ['owner_protected', "The owner's role can't be changed."],
  ['own_role', "You can't change your own role."],
  ['not_allowed', notAllowedText],
  ['membership_not_found', "They're no longer on the team."],
]);

/** The role wasn't changed: the server had a problem, didn't answer, or refused too many requests. */
const notChanged = (body?: unknown) => `The role wasn't changed. ${troubleText(body)}`;

/**
 * Asks the api to give membership `id` the role `role` (`PATCH /api/v1/memberships/:id`). Problems
 * are told apart by their stable `code`; web writes its own wording. In the browser the client is
 * the shared browser-side one, which soft-refreshes the page on `not_allowed`.
 */
export async function changeRole(
  id: string,
  role: GivableRole,
  client: Client<paths> = createApiClient(),
): Promise<RoleChangeOutcome> {
  try {
    const { data, error } = await client.PATCH('/api/v1/memberships/{id}', {
      params: { path: { id } },
      body: { role },
    });
    if (data) return { kind: 'changed', role: data.role };
    const code = Problem.safeParse(error).data?.code;
    return { kind: 'failed', message: messages.get(code ?? '') ?? notChanged(error) };
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return { kind: 'failed', message: notChanged() };
  }
}

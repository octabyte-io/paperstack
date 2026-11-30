import type { Client } from 'openapi-fetch';
import { createApiClient } from '@/lib/api/client';
import type { components, paths } from '@/lib/api/schema.gen';
import { type Banner, Problem, troubleBanner, notAllowedText } from '@/form-problem';

/** What `POST /api/v1/invites` takes, from the api's generated types. */
type InviteBody = paths['/api/v1/invites']['post']['requestBody']['content']['application/json'];

/** A just-made invite, and whether its email went. */
export type CreatedInvite = components['schemas']['CreatedInvite'];

/** What the invite form shows after a failed invite. */
export interface InviteFormState {
  fieldErrors: Partial<Record<keyof InviteBody, string>>;
  banner?: Banner;
}

/** The server had a problem, didn't answer, or refused too many requests (`body`, its answer). */
const serverTrouble = (body?: unknown): InviteFormState => ({
  fieldErrors: {},
  banner: troubleBanner("The invite wasn't saved", body),
});

const onEmail = (email: string): InviteFormState => ({ fieldErrors: { email } });

/**
 * Turns the body of a failed `POST /api/v1/invites` (`undefined` when the api didn't answer) into
 * what the form shows. Problems are told apart by their stable `code`; web writes its own wording,
 * and anything unexpected gets a generic message.
 */
export function inviteProblemToFormState(body: unknown): InviteFormState {
  const parsed = Problem.safeParse(body);
  if (!parsed.success) return serverTrouble();
  const { code, errors = [] } = parsed.data;
  switch (code) {
    case 'validation_failed':
      return errors.some(({ field }) => field === 'email')
        ? onEmail('Enter an email address, like jane@acme.com.')
        : serverTrouble();
    case 'already_on_team':
      return onEmail('Already on the team.');
    case 'already_on_team_deactivated':
      return onEmail('Already on the team but deactivated. Reactivate them instead.');
    case 'already_invited':
      return onEmail('Already invited. Use Resend instead.');
    case 'not_allowed':
      return {
        fieldErrors: {},
        banner: { tone: 'danger', title: notAllowedText },
      };
    default:
      return serverTrouble(body);
  }
}

/**
 * Sends the invite (email and chosen role) to `POST /api/v1/invites`: the saved invite with whether
 * its email went, or what the form shows next. In the browser the client is the shared
 * browser-side one.
 */
export async function sendInvite(
  body: Required<InviteBody>,
  client: Client<paths> = createApiClient(),
): Promise<CreatedInvite | InviteFormState> {
  try {
    const { data, error } = await client.POST('/api/v1/invites', { body });
    return data ?? inviteProblemToFormState(error);
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return inviteProblemToFormState(undefined);
  }
}

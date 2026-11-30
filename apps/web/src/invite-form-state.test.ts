import createClient from 'openapi-fetch';
import { describe, expect, it } from 'vitest';
import { inviteProblemToFormState, sendInvite } from './invite-form-state';
import type { paths } from './lib/api/schema.gen';

const problem = (status: number, code: string, extra: object = {}) => ({
  type: 'about:blank',
  title: 'Problem',
  status,
  detail: 'Something the api said.',
  code,
  ...extra,
});

describe('what the invite form shows after a failed invite', () => {
  it('asks for a real email when the api says the email is not valid', () => {
    const body = problem(400, 'validation_failed', {
      errors: [{ field: 'email', message: 'Invalid email address' }],
    });

    expect(inviteProblemToFormState(body)).toEqual({
      fieldErrors: { email: 'Enter an email address, like jane@acme.com.' },
    });
  });

  it('says the person is already on the team', () => {
    expect(inviteProblemToFormState(problem(409, 'already_on_team'))).toEqual({
      fieldErrors: { email: 'Already on the team.' },
    });
  });

  it('says the person is on the team but deactivated, to reactivate them instead', () => {
    expect(inviteProblemToFormState(problem(409, 'already_on_team_deactivated'))).toEqual({
      fieldErrors: { email: 'Already on the team but deactivated. Reactivate them instead.' },
    });
  });

  it('says the email is already invited, pointing to its invite in the list', () => {
    expect(inviteProblemToFormState(problem(409, 'already_invited'))).toEqual({
      fieldErrors: {
        email: 'Already invited. Use Resend instead.',
      },
    });
  });

  it('says the role does not allow inviting', () => {
    expect(inviteProblemToFormState(problem(403, 'not_allowed'))).toEqual({
      fieldErrors: {},
      banner: { tone: 'danger', title: "Your role doesn't allow this." },
    });
  });

  it.each([
    ['no answer', undefined],
    ['a body that is not a problem', '<html>Bad gateway</html>'],
    ['an unknown problem', problem(500, 'internal_error')],
    [
      'a field the form does not have',
      problem(400, 'validation_failed', { errors: [{ field: 'team', message: 'Unknown field.' }] }),
    ],
  ])('shows a generic red banner for %s', (_, body) => {
    expect(inviteProblemToFormState(body)).toEqual({
      fieldErrors: {},
      banner: {
        tone: 'danger',
        title: "The invite wasn't saved",
        text: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
      },
    });
  });
});

describe('sending an invite', () => {
  it('sends the email with the chosen role and hands back the saved invite and its delivery', async () => {
    const sent: unknown[] = [];
    const saved = {
      id: 'i1',
      email: 'kim@acme.com',
      role: 'viewer',
      status: 'pending',
      invitedBy: { id: 'u1', name: 'Jane Müller' },
      sentAt: '2026-10-05T08:00:00.000Z',
      expiresAt: '2026-10-12T08:00:00.000Z',
      delivery: { sent: true },
    };
    const client = createClient<paths>({
      baseUrl: 'http://paperstack.test',
      fetch: async (request) => {
        sent.push({
          method: request.method,
          url: request.url,
          body: (await request.json()) as unknown,
        });
        return new Response(JSON.stringify(saved), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      },
    });

    const result = await sendInvite({ email: 'kim@acme.com', role: 'viewer' }, client);

    expect(sent).toEqual([
      {
        method: 'POST',
        url: 'http://paperstack.test/api/v1/invites',
        body: { email: 'kim@acme.com', role: 'viewer' },
      },
    ]);
    expect(result).toEqual(saved);
  });

  it('turns a refusal into what the form shows', async () => {
    const client = createClient<paths>({
      baseUrl: 'http://paperstack.test',
      fetch: () =>
        Promise.resolve(
          new Response(JSON.stringify(problem(409, 'already_on_team')), {
            status: 409,
            headers: { 'content-type': 'application/problem+json' },
          }),
        ),
    });

    expect(await sendInvite({ email: 'kim@acme.com', role: 'admin' }, client)).toEqual({
      fieldErrors: { email: 'Already on the team.' },
    });
  });
});

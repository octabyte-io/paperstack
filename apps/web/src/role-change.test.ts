import createClient from 'openapi-fetch';
import { describe, expect, it } from 'vitest';
import type { paths } from './lib/api/schema.gen';
import { changeRole, roleChangeStep } from './role-change';

const adminLoses = [
  'open the Team page or invite people',
  'change roles',
  'deactivate people',
  'change organization settings',
];

describe('what picking a new role for someone does first', () => {
  it.each([
    ['viewer', 'member'],
    ['viewer', 'admin'],
    ['member', 'admin'],
  ] as const)('raising %s to %s sends the change at once', (from, to) => {
    expect(roleChangeStep('Lina Park', from, to)).toEqual({ kind: 'send' });
  });

  it('picking the role they already have does nothing', () => {
    expect(roleChangeStep('Lina Park', 'member', 'member')).toEqual({ kind: 'none' });
  });

  it('lowering an Admin to Member asks first, listing the team and settings rights they lose', () => {
    expect(roleChangeStep('Tom Becker', 'admin', 'member')).toEqual({
      kind: 'confirm',
      question: 'Make Tom Becker a Member?',
      lead: 'Tom will no longer be able to:',
      loses: adminLoses,
      confirmLabel: 'Make Member',
    });
  });

  it('lowering an Admin to Viewer also lists uploading', () => {
    expect(roleChangeStep('Tom Becker', 'admin', 'viewer')).toEqual({
      kind: 'confirm',
      question: 'Make Tom Becker a Viewer?',
      lead: 'Tom will no longer be able to:',
      loses: ['upload documents', ...adminLoses],
      confirmLabel: 'Make Viewer',
    });
  });

  it('lowering a Member to Viewer lists only uploading', () => {
    expect(roleChangeStep('Lina Park', 'member', 'viewer')).toEqual({
      kind: 'confirm',
      question: 'Make Lina Park a Viewer?',
      lead: 'Lina will no longer be able to:',
      loses: ['upload documents'],
      confirmLabel: 'Make Viewer',
    });
  });
});

/** A client whose api answers every call with `status` and `body`, recording what was sent. */
function clientAnswering(status: number, body: unknown, sent: unknown[] = []) {
  return createClient<paths>({
    baseUrl: 'http://paperstack.test',
    fetch: async (request) => {
      sent.push({
        method: request.method,
        url: request.url,
        body: (await request.json()) as unknown,
      });
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    },
  });
}

const problem = (status: number, code: string) => ({
  type: 'about:blank',
  title: 'Problem',
  status,
  detail: 'Something the api said.',
  code,
});

describe('changing a role through the api', () => {
  it('sends the new role for the membership and hands back the role it now has', async () => {
    const sent: unknown[] = [];
    const client = clientAnswering(200, { id: 'm2', role: 'admin' }, sent);

    expect(await changeRole('m2', 'admin', client)).toEqual({ kind: 'changed', role: 'admin' });
    expect(sent).toEqual([
      {
        method: 'PATCH',
        url: 'http://paperstack.test/api/v1/memberships/m2',
        body: { role: 'admin' },
      },
    ]);
  });

  it.each([
    ['owner_protected', 403, "The owner's role can't be changed."],
    ['own_role', 403, "You can't change your own role."],
    ['not_allowed', 403, "Your role doesn't allow this."],
    ['membership_not_found', 404, "They're no longer on the team."],
    [
      'internal_error',
      500,
      "The role wasn't changed. PaperStack's server had a problem or didn't answer. Try again in a moment.",
    ],
  ])('says why when the api refuses with %s', async (code, status, message) => {
    const client = clientAnswering(status, problem(status, code));

    expect(await changeRole('m2', 'viewer', client)).toEqual({ kind: 'failed', message });
  });

  it('says so when the api does not answer', async () => {
    const client = createClient<paths>({
      baseUrl: 'http://paperstack.test',
      fetch: () => Promise.reject(new TypeError('Failed to fetch')),
    });

    expect(await changeRole('m2', 'viewer', client)).toEqual({
      kind: 'failed',
      message:
        "The role wasn't changed. PaperStack's server had a problem or didn't answer. Try again in a moment.",
    });
  });
});

import { describe, expect, it } from 'vitest';
import { renameOutcome, revokeOutcome } from './access-token-changes';

const gone = { code: 'access_token_not_found', detail: 'No such access token.' };

describe('renaming an access token', () => {
  const renamed = {
    id: '01900000-0000-7000-8000-000000000001',
    name: 'Nightly backup',
    hint: 'a1b2',
    scopes: ['documents:read'],
    createdAt: '2026-06-01T10:00:00.000Z',
    expiresAt: '2026-07-01T10:00:00.000Z',
    lastUsedAt: null,
    lastUsedIp: null,
    lastUsedProgram: null,
    status: 'working',
    revokedAt: null,
    revokedBy: null,
  };

  it('answers the renamed token the api sent back', () => {
    expect(renameOutcome(200, renamed)).toEqual({
      kind: 'renamed',
      token: renamed,
      note: { tone: 'success', title: 'Renamed', text: 'It\'s now called "Nightly backup".' },
    });
  });

  it('says it wasn’t renamed when the answer isn’t a token', () => {
    expect(renameOutcome(200, { name: 'Nightly backup' })).toMatchObject({
      kind: 'failed',
      note: { tone: 'danger', title: 'Not renamed' },
    });
  });

  it('puts a refused name under the name box', () => {
    expect(
      renameOutcome(400, {
        code: 'validation_failed',
        detail: 'Some input is wrong.',
        errors: [{ field: 'name', message: "Name can't be empty." }],
      }),
    ).toEqual({ kind: 'bad-name', error: "Name can't be empty." });
  });

  it('says the token has ended when it is no longer found', () => {
    expect(renameOutcome(404, gone)).toMatchObject({
      kind: 'failed',
      note: { tone: 'info', title: 'This token has ended' },
    });
  });

  it('says it wasn’t renamed when the server had trouble or didn’t answer', () => {
    expect(renameOutcome(0, undefined)).toMatchObject({
      kind: 'failed',
      note: { tone: 'danger', title: 'Not renamed' },
    });
  });
});

describe('revoking an access token', () => {
  it('is done on 204', () => {
    expect(revokeOutcome(204, undefined)).toEqual({ kind: 'revoked' });
  });

  it('says the token has ended when it is no longer found, or why not otherwise', () => {
    expect(revokeOutcome(404, gone)).toMatchObject({ note: { title: 'This token has ended' } });
    expect(revokeOutcome(500, {})).toMatchObject({ note: { title: 'Not revoked' } });
  });
});

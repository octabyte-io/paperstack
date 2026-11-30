import { describe, expect, it, vi } from 'vitest';
import type { SignedIn } from './signed-in';
import { type Confirm, type ConfirmAnswer, verifyPage } from './verify-page-state';

const problem = (status: number, code: string, detail = 'Something the api said.') => ({
  type: 'about:blank',
  title: 'Problem',
  status,
  detail,
  code,
});

const ann = (emailVerified: boolean): SignedIn => ({
  user: { id: 'u1', name: 'Ann Lee', email: 'ann@example.com', emailVerified },
  membership: { id: 'm1', organizationId: 'o1', role: 'owner' },
  organization: { id: 'o1', name: 'Acme Docs', logoUrl: null },
  can: [],
  topLevel: 'manage',
});

/** A stand-in for the api's confirm endpoint that always gives `answer`. */
const api = (answer: ConfirmAnswer) => vi.fn<Confirm>(() => Promise.resolve(answer));

const link = '#AbC-12_xyz';

describe('the verify page', () => {
  it('opens on the "Verify email address" button without asking the api anything', () => {
    const confirm = api({ status: 204 });

    expect(verifyPage(link, undefined, confirm).opening).toEqual({ kind: 'ready' });
    expect(confirm).not.toHaveBeenCalled();
  });

  it('sends the link’s token to the api only when the button is pressed', async () => {
    const confirm = api({ status: 204 });
    const page = verifyPage(link, undefined, confirm);

    await page.press();

    expect(confirm.mock.calls).toEqual([['AbC-12_xyz']]);
  });

  it('says the email is verified, with nothing to refresh for a signed-out browser', async () => {
    const page = verifyPage(link, undefined, api({ status: 204 }));

    expect(await page.press()).toEqual({ kind: 'verified', refreshSignedIn: false });
  });

  it('refreshes the signed-in data after verifying in a signed-in browser', async () => {
    const page = verifyPage(link, ann(false), api({ status: 204 }));

    expect(await page.press()).toEqual({ kind: 'verified', refreshSignedIn: true });
  });

  it('shows the dead-link screen when the api says the link no longer works', async () => {
    const page = verifyPage(
      link,
      ann(false),
      api({ status: 404, body: problem(404, 'verify_link_dead') }),
    );

    expect(await page.press()).toEqual({ kind: 'dead' });
  });

  it.each(['', '#', '#not a token'])(
    'opens on the dead-link screen with no token in %j, asking the api nothing',
    async (hash) => {
      const confirm = api({ status: 204 });
      const page = verifyPage(hash, undefined, confirm);

      expect(page.opening).toEqual({ kind: 'dead' });
      expect(await page.press()).toEqual({ kind: 'dead' });
      expect(confirm).not.toHaveBeenCalled();
    },
  );

  it('says "already verified" instead of the dead link to a signed-in, verified person', async () => {
    expect(verifyPage('', ann(true), api({ status: 204 })).opening).toEqual({
      kind: 'already-verified',
    });
    const page = verifyPage(
      link,
      ann(true),
      api({ status: 404, body: problem(404, 'verify_link_dead') }),
    );
    expect(await page.press()).toEqual({ kind: 'already-verified' });
  });

  it('keeps the dead-link screen for a signed-in person who is not verified', () => {
    expect(verifyPage('', ann(false), api({ status: 204 })).opening).toEqual({ kind: 'dead' });
  });

  it('shows the api’s message after too many tries, keeping the button', async () => {
    const tooMany = problem(
      429,
      'too_many_attempts',
      'Too many tries. Try again in a few minutes.',
    );
    const page = verifyPage(link, undefined, api({ status: 429, body: tooMany }));

    expect(await page.press()).toEqual({
      kind: 'ready',
      banner: { tone: 'warning', title: 'Too many tries. Try again in a few minutes.' },
    });
  });

  it.each<ConfirmAnswer>([{ status: 500, body: problem(500, 'internal_error') }, { status: 502 }])(
    'says the server had trouble, keeping the button, for %j',
    async (answer) => {
      const page = verifyPage(link, undefined, api(answer));

      expect(await page.press()).toEqual({
        kind: 'ready',
        banner: {
          tone: 'danger',
          title: "Verifying didn't work",
          text: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
        },
      });
    },
  );
});

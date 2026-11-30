import { describe, expect, it } from 'vitest';
import {
  deactivateConfirm,
  deactivateOffer,
  deactivateOutcome,
  reactivateOutcome,
} from './deactivation';
import type { Membership } from './team-list';

const lina: Membership = {
  id: 'm2',
  userId: 'u2',
  name: 'Lina Park',
  email: 'lina@acme.com',
  role: 'member',
  joinedAt: '2026-09-15T08:00:00.000Z',
  lastSignedInAt: null,
  deactivatedAt: null,
};

const owner: Membership = { ...lina, id: 'm1', name: 'Jane Müller', role: 'owner' };

const problem = (status: number, code: string) => ({
  type: 'about:blank',
  title: 'Refused',
  status,
  code,
  detail: 'Whatever the api says.',
});

describe('what a person panel offers about deactivating', () => {
  const manager = { isYou: false, canDeactivate: true };

  it('offers Deactivate for another active person, Admins included', () => {
    expect(deactivateOffer(lina, manager)).toEqual({ kind: 'offer' });
    expect(deactivateOffer({ ...lina, role: 'admin' }, manager)).toEqual({ kind: 'offer' });
  });

  it("says why there is no Deactivate on the Owner's panel, even the Owner's own", () => {
    const why = { kind: 'why', text: "The owner can't be deactivated." };

    expect(deactivateOffer(owner, manager)).toEqual(why);
    expect(deactivateOffer(owner, { ...manager, isYou: true })).toEqual(why);
  });

  it('says why there is no Deactivate on your own panel', () => {
    expect(deactivateOffer({ ...lina, role: 'admin' }, { ...manager, isYou: true })).toEqual({
      kind: 'why',
      text: "You can't deactivate yourself.",
    });
  });

  it('offers Reactivate for someone deactivated', () => {
    expect(
      deactivateOffer({ ...lina, deactivatedAt: '2026-10-01T08:00:00.000Z' }, manager),
    ).toEqual({ kind: 'reactivate' });
  });

  it('offers nothing, not even Reactivate, and explains nothing, without team.deactivate', () => {
    const viewer = { isYou: false, canDeactivate: false };

    expect(deactivateOffer(lina, viewer)).toEqual({ kind: 'none' });
    expect(deactivateOffer(owner, viewer)).toEqual({ kind: 'none' });
    expect(deactivateOffer(lina, { ...viewer, isYou: true })).toEqual({ kind: 'none' });
    expect(deactivateOffer({ ...lina, deactivatedAt: '2026-10-01T08:00:00.000Z' }, viewer)).toEqual(
      { kind: 'none' },
    );
  });
});

describe('the confirm before deactivating', () => {
  it('asks with the agreed wording', () => {
    expect(deactivateConfirm('Lina Park')).toEqual({
      ask: 'Deactivate…',
      question: 'Deactivate Lina Park?',
      lines: [
        "They're signed out at once, on every device.",
        'Their documents stay, and invites they sent keep working.',
        'You can reactivate them later with the same role.',
      ],
      confirm: 'Deactivate',
      back: 'Keep active',
    });
  });
});

describe('what the panel shows after asking to deactivate', () => {
  it('hands back the row the api answered, with a note naming them', () => {
    const row = { ...lina, deactivatedAt: '2026-10-12T09:00:00.000Z' };

    expect(deactivateOutcome(200, row)).toEqual({
      kind: 'deactivated',
      membership: row,
      note: {
        tone: 'success',
        title: 'Lina Park is deactivated',
        text: "They were signed out and can't sign in. Their documents stay.",
      },
    });
  });

  it.each([
    ['owner_protected', 403, "The owner can't be deactivated."],
    ['own_membership', 403, "You can't deactivate yourself."],
    ['not_allowed', 403, "Your role doesn't allow this."],
  ])('says why in a red note when the api refuses with %s', (code, status, text) => {
    expect(deactivateOutcome(status, problem(status, code))).toEqual({
      kind: 'failed',
      note: { tone: 'danger', title: 'Not deactivated', text },
    });
  });

  it('says they are gone, and asks for a fresh list, on membership_not_found', () => {
    expect(deactivateOutcome(404, problem(404, 'membership_not_found'))).toEqual({
      kind: 'gone',
      note: {
        tone: 'info',
        title: "They're no longer on the team",
        text: 'The list is now up to date.',
      },
    });
  });

  it('says the server had trouble on any other answer, or none', () => {
    const failed = {
      kind: 'failed',
      note: {
        tone: 'danger',
        title: 'Not deactivated',
        text: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
      },
    };

    expect(deactivateOutcome(500, problem(500, 'internal_error'))).toEqual(failed);
    expect(deactivateOutcome(0, undefined)).toEqual(failed);
    expect(deactivateOutcome(200, { surprise: true })).toEqual(failed);
  });

  it('says the server had trouble when a 200 answers only part of a row', () => {
    expect(deactivateOutcome(200, { id: lina.id, name: lina.name })).toMatchObject({
      kind: 'failed',
    });
    expect(deactivateOutcome(200, { ...lina, role: 'boss' })).toMatchObject({ kind: 'failed' });
  });
});

describe('what the panel shows after asking to reactivate', () => {
  it('hands back the row the api answered, with an active again note', () => {
    expect(reactivateOutcome(200, lina)).toEqual({
      kind: 'reactivated',
      membership: lina,
      note: {
        tone: 'success',
        title: 'Lina Park is active again',
        text: 'They can sign in with the same password and get the same role.',
      },
    });
  });

  it('says why in a red note when the api refuses with not_allowed', () => {
    expect(reactivateOutcome(403, problem(403, 'not_allowed'))).toEqual({
      kind: 'failed',
      note: { tone: 'danger', title: 'Not reactivated', text: "Your role doesn't allow this." },
    });
  });

  it('says they are gone, and asks for a fresh list, on membership_not_found', () => {
    expect(reactivateOutcome(404, problem(404, 'membership_not_found'))).toMatchObject({
      kind: 'gone',
      note: { tone: 'info', title: "They're no longer on the team" },
    });
  });

  it('says the server had trouble on any other answer, or none', () => {
    const failed = {
      kind: 'failed',
      note: {
        tone: 'danger',
        title: 'Not reactivated',
        text: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
      },
    };

    expect(reactivateOutcome(500, problem(500, 'internal_error'))).toEqual(failed);
    expect(reactivateOutcome(0, undefined)).toEqual(failed);
    expect(reactivateOutcome(200, { surprise: true })).toEqual(failed);
  });
});

// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Membership } from '@/team-list';
import { fakeScreenWidth } from '@/testing/screen-width';
import { TeamList } from './team-list';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const lina: Membership = {
  id: '5b0c1f4e-0000-4000-8000-000000000002',
  userId: 'u2',
  name: 'Lina Park',
  email: 'lina@acme.com',
  role: 'member',
  joinedAt: '2026-09-15T08:00:00.000Z',
  lastSignedInAt: null,
  deactivatedAt: null,
};

beforeEach(() => {
  fakeScreenWidth(false);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show(canSeeAccessTokens: boolean) {
  render(
    <TeamList
      people={[lina]}
      invites={[]}
      yourMembershipId="m1"
      canInvite={false}
      canChangeRole={false}
      canDeactivate={false}
      canSeeAccessTokens={canSeeAccessTokens}
    />,
  );
  return userEvent.setup();
}

const linaRow = () =>
  screen.getAllByRole('row').find((row) => row.dataset.membership === lina.id) as HTMLElement;

describe('"See their access tokens" on the Team page', () => {
  it('opens Settings → Access tokens filtered to the person, from their details', async () => {
    const user = show(true);

    await user.click(linaRow());

    const panel = screen.getByRole('dialog', { name: 'Details for Lina Park' });
    const link = within(panel).getByRole('link', { name: 'See their access tokens' });
    expect(link.getAttribute('href')).toBe(`/settings/access-tokens?person=${lina.id}`);
  });

  it('opens Settings → Access tokens filtered to the person, from their row', () => {
    show(true);

    const link = within(linaRow()).getByRole('link', { name: 'See their access tokens' });
    expect(link.getAttribute('href')).toBe(`/settings/access-tokens?person=${lina.id}`);
  });

  it('leaves the row’s details closed when its link is clicked', async () => {
    const user = show(true);

    await user.click(within(linaRow()).getByRole('link', { name: 'See their access tokens' }));

    expect(screen.queryByRole('dialog', { name: 'Details for Lina Park' })).toBeNull();
  });

  it('is not offered to a role that may not manage everyone’s tokens', async () => {
    const user = show(false);

    expect(within(linaRow()).queryByRole('link', { name: 'See their access tokens' })).toBeNull();
    await user.click(linaRow());

    const panel = screen.getByRole('dialog', { name: 'Details for Lina Park' });
    expect(within(panel).queryByRole('link', { name: 'See their access tokens' })).toBeNull();
  });
});

// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userGuideStart } from '@/guide-link';
import type { SignedIn } from '@/signed-in';
import { SignedInUserMenu } from './signed-in-user-menu';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));

// The menu's theme switch follows the system's light or dark setting through `matchMedia`, which
// jsdom lacks: here the system asks for light.
beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const signedInAs = (role: SignedIn['membership']['role']): SignedIn => ({
  user: { id: 'u1', name: 'Ali Hassan', email: 'ali@acme.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  topLevel: role === 'viewer' ? 'view' : 'delete',
  can: role === 'viewer' ? ['documents.view'] : ['documents.view', 'documents.upload'],
});

describe("the signed-in user's menu", () => {
  it.each(['owner', 'admin', 'member', 'viewer'] as const)(
    'opens About PaperStack on the floating panel for the %s',
    async (role) => {
      render(<SignedInUserMenu signedIn={signedInAs(role)} />);

      await userEvent.click(screen.getByRole('button', { name: 'User menu for Ali Hassan' }));
      await userEvent.click(await screen.findByRole('button', { name: 'About PaperStack' }));

      const panel = await screen.findByRole('dialog', { name: 'About PaperStack' });
      expect(panel.textContent).toContain('Copyright 2026 OctaByte');
    },
  );

  it.each(['owner', 'admin', 'member', 'viewer'] as const)(
    "offers the %s the User guide's start page in a new tab, next to the API docs",
    async (role) => {
      render(<SignedInUserMenu signedIn={signedInAs(role)} />);

      await userEvent.click(screen.getByRole('button', { name: 'User menu for Ali Hassan' }));

      const guide = await screen.findByRole('link', { name: /^User guide/ });
      expect(guide.getAttribute('href')).toBe(userGuideStart);
      expect(guide.getAttribute('target')).toBe('_blank');
      const apiDocs = screen.getByRole('link', { name: /^API docs/ });
      expect(guide.nextElementSibling).toBe(apiDocs);
    },
  );
});

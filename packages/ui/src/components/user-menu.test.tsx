import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UserMenu } from './user-menu';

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

describe('the user menu', () => {
  it('offers the API docs between Change password and Sign out, opening in a new tab', async () => {
    render(
      <UserMenu
        name="Sara Khan"
        email="sara@example.com"
        detail="Owner · Acme"
        profileHref="/profile"
        userGuideHref="https://guide.example/user/README.md"
        apiDocsHref="/api/docs"
        onChangePassword={() => undefined}
        onAbout={() => undefined}
        onSignOut={() => undefined}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'User menu for Sara Khan' }));

    const docs = await screen.findByRole('link', { name: /API docs/ });
    expect(docs.getAttribute('href')).toBe('/api/docs');
    expect(docs.getAttribute('target')).toBe('_blank');
    expect(docs.getAttribute('rel')).toBe('noopener noreferrer');
    const menu = screen.getByRole('dialog');
    const items = [...menu.querySelectorAll('a, button')].map((item) => item.textContent.trim());
    const changePassword = items.indexOf('Change password');
    const signOut = items.indexOf('Sign out');
    const apiDocs = items.findIndex((text) => text.startsWith('API docs'));
    expect(changePassword).toBeGreaterThanOrEqual(0);
    expect(apiDocs).toBeGreaterThan(changePassword);
    expect(signOut).toBeGreaterThan(apiDocs);
  });

  it('offers the User guide right before the API docs, opening in a new tab', async () => {
    render(
      <UserMenu
        name="Ali Hassan"
        email="ali@example.com"
        detail="Viewer · Acme"
        profileHref="/profile"
        userGuideHref="https://guide.example/user/README.md"
        apiDocsHref="/api/docs"
        onChangePassword={() => undefined}
        onAbout={() => undefined}
        onSignOut={() => undefined}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'User menu for Ali Hassan' }));

    const guide = await screen.findByRole('link', { name: /^User guide/ });
    expect(guide.getAttribute('href')).toBe('https://guide.example/user/README.md');
    expect(guide.getAttribute('target')).toBe('_blank');
    expect(guide.getAttribute('rel')).toBe('noopener noreferrer');
    const menu = screen.getByRole('dialog');
    const items = [...menu.querySelectorAll('a, button')].map((item) => item.textContent.trim());
    const apiDocs = items.findIndex((text) => text.startsWith('API docs'));
    expect(items.findIndex((text) => text.startsWith('User guide'))).toBe(apiDocs - 1);
  });

  it('offers About PaperStack after the API docs, which calls its callback and closes the menu', async () => {
    const onAbout = vi.fn();
    render(
      <UserMenu
        name="Ali Hassan"
        email="ali@example.com"
        detail="Viewer · Acme"
        profileHref="/profile"
        userGuideHref="https://guide.example/user/README.md"
        apiDocsHref="/api/docs"
        onChangePassword={() => undefined}
        onAbout={onAbout}
        onSignOut={() => undefined}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'User menu for Ali Hassan' }));

    const menu = await screen.findByRole('dialog');
    const items = [...menu.querySelectorAll('a, button')].map((item) => item.textContent.trim());
    const apiDocs = items.findIndex((text) => text.startsWith('API docs'));
    expect(items.indexOf('About PaperStack')).toBe(apiDocs + 1);

    await userEvent.click(screen.getByRole('button', { name: 'About PaperStack' }));
    expect(onAbout).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });
});

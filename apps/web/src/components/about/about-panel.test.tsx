// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import packageJson from '../../../package.json';
import { AboutPanel } from './about-panel';

afterEach(cleanup);

describe('the About PaperStack panel', () => {
  it('shows the version, the license line, the copyright line and the two license links', () => {
    render(<AboutPanel open onClose={() => undefined} />);

    const panel = screen.getByRole('dialog', { name: 'About PaperStack' });
    expect(within(panel).getByText(`PaperStack v${packageJson.version}`)).toBeDefined();
    expect(
      within(panel).getByText(
        'Source-available under FSL-1.1-ALv2 · each release becomes Apache-2.0 two years later',
      ),
    ).toBeDefined();
    expect(within(panel).getByText('Copyright 2026 OctaByte')).toBeDefined();
    expect(within(panel).getByRole('link', { name: 'License' }).getAttribute('href')).toBe(
      '/licenses',
    );
    expect(
      within(panel).getByRole('link', { name: 'Open-source software used' }).getAttribute('href'),
    ).toBe('/licenses#third-party');
  });

  it("links “What the license means” to the Licensing page at the running version's tag, in a new tab", () => {
    render(<AboutPanel open onClose={() => undefined} />);

    const link = within(screen.getByRole('dialog', { name: 'About PaperStack' })).getByRole(
      'link',
      { name: /^What the license means/ },
    );
    expect(link.textContent).toBe('What the license means (opens in a new tab)');
    expect(link.getAttribute('href')).toBe(
      `https://github.com/octabyte-io/paperstack/blob/v${packageJson.version}/docs/guide/licensing.md`,
    );
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it("names no license but PaperStack's own: no plugin's", () => {
    render(<AboutPanel open onClose={() => undefined} />);

    const text = screen.getByRole('dialog', { name: 'About PaperStack' }).textContent;
    expect(text).not.toMatch(/plugin|MIT|UNLICENSED/i);
    expect(text.match(/FSL-1\.1-ALv2/g)).toHaveLength(1);
  });

  it('closes with its close button', async () => {
    const onClose = vi.fn();
    render(<AboutPanel open onClose={onClose} />);

    await userEvent.click(screen.getByRole('button', { name: 'Close About PaperStack' }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

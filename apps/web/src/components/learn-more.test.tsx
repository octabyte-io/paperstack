// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import packageJson from '../../package.json' with { type: 'json' };
import { LearnMore } from './learn-more';

afterEach(cleanup);

describe('a "Learn more" link', () => {
  it('opens its User guide part for the running version in a new tab, named by its topic', () => {
    render(
      <LearnMore
        target={{ page: 'user/ocr.md', heading: 'the-ocr-status', topic: 'the OCR status' }}
      />,
    );

    const link = screen.getByRole('link', {
      name: 'Learn more about the OCR status (opens in a new tab)',
    });
    expect(link.getAttribute('href')).toBe(
      `https://github.com/octabyte-io/paperstack/blob/v${packageJson.version}/docs/guide/user/ocr.md#the-ocr-status`,
    );
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.textContent).toMatch(/^Learn more/);
  });

  it('opens a page at its top when no heading is given', () => {
    render(<LearnMore target={{ page: 'user/email.md', topic: 'email' }} />);

    expect(screen.getByRole('link').getAttribute('href')).toBe(
      `https://github.com/octabyte-io/paperstack/blob/v${packageJson.version}/docs/guide/user/email.md`,
    );
  });
});

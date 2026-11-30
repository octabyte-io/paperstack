import { within } from '@testing-library/react';
import { expect } from 'vitest';
import { guideLink } from '@/guide-link';

/**
 * Checks `place` shows one "Learn more" link about `topic`, opening the User guide's `page` (at
 * `heading`, when given) in a new tab.
 */
export function expectLearnMore(
  place: HTMLElement,
  { topic, page, heading }: { topic: string; page: string; heading?: string },
): void {
  const link = within(place).getByRole('link', {
    name: `Learn more about ${topic} (opens in a new tab)`,
  });
  expect(link.getAttribute('href')).toBe(guideLink(page, heading));
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
}

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NamedUser } from '@/components/named-user';

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };

/** The visible text of `html`: tags dropped, spaces squeezed. */
const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** The class of the initials circle (the element holding "SH") and of the name. */
function looks(html: string) {
  return {
    circle: /<span[^>]*class="([^"]*)"[^>]*>SH<\/span>/.exec(html)?.[1] ?? '',
    name: /<span[^>]*class="([^"]*)"[^>]*>Sara Hill<\/span>/.exec(html)?.[1] ?? '',
  };
}

describe('a user a document names', () => {
  it('shows the initials circle and the name, in the normal look, when active', () => {
    for (const compact of [false, true]) {
      const html = renderToStaticMarkup(<NamedUser user={sara} compact={compact} />);
      const { circle, name } = looks(html);

      expect(textOf(html)).toBe('SH Sara Hill');
      expect(circle).not.toContain('grayscale');
      expect(name).not.toContain('text-ink-3');
      expect(html).not.toContain('title=');
    }
  });

  it('greys the circle and the name and adds "Deactivated" after it when deactivated', () => {
    const html = renderToStaticMarkup(<NamedUser user={{ ...sara, deactivated: true }} />);
    const { circle, name } = looks(html);

    expect(textOf(html)).toBe('SH Sara Hill · Deactivated');
    expect(circle).toContain('grayscale');
    expect(name).toContain('text-ink-3');
    expect(html).not.toMatch(/inactive/i);
  });

  it('keeps "Deactivated" to the hover text in the compact form', () => {
    const html = renderToStaticMarkup(<NamedUser user={{ ...sara, deactivated: true }} compact />);
    const { circle, name } = looks(html);

    expect(textOf(html)).toBe('SH Sara Hill');
    expect(html).toContain('title="Deactivated"');
    expect(circle).toContain('grayscale');
    expect(name).toContain('text-ink-3');
  });
});

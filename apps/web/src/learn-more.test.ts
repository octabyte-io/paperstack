import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import GithubSlugger from 'github-slugger';
import { describe, expect, it } from 'vitest';
import { type GuideTarget, learnMore, officialSectionTarget } from './learn-more';

/** The real guides' folder, `docs/guide/` at the repo's root. */
const guideFolder = fileURLToPath(new URL('../../../docs/guide/', import.meta.url));

/** The GitHub slugs of every heading on the guide page `page`, as GitHub makes them. */
function headingSlugs(page: string): string[] {
  const text = readFileSync(`${guideFolder}${page}`, 'utf8').replace(/^```[\s\S]*?^```/gm, '');
  const slugger = new GithubSlugger();
  return [...text.matchAll(/^#{1,6}\s+(.+?)\s*#*$/gm)].map(([, heading = '']) =>
    slugger.slug(heading),
  );
}

describe('the "Learn more" targets', () => {
  it.each(Object.entries<GuideTarget>(learnMore))(
    '%s points at a page and heading that exist in the User guide',
    (_, { page, heading }) => {
      expect(page).toMatch(/^user\/[a-z-]+\.md$/);
      const slugs = headingSlugs(page);
      if (heading !== undefined) expect(slugs).toContain(heading);
    },
  );

  it('are eight screens, each to its own topic page', () => {
    const pages = new Set(Object.values(learnMore).map(({ page }) => page));
    expect([...pages].sort()).toEqual([
      'user/access.md',
      'user/ai-suggestions.md',
      'user/audit-log.md',
      'user/email.md',
      'user/managing-custom-fields.md',
      'user/ocr.md',
      'user/plugins.md',
      'user/search.md',
    ]);
  });

  it('cover the OCR and AI sections of the details panel, and no other plugin section', () => {
    expect(officialSectionTarget('ocr', 'ocr')).toBe(learnMore.ocrStatus);
    expect(officialSectionTarget('ai', 'suggestions')).toBe(learnMore.aiSuggestions);
    expect(officialSectionTarget('ocr', 'languages')).toBeUndefined();
    expect(officialSectionTarget('hello', 'ocr')).toBeUndefined();
    expect(officialSectionTarget('constructor', 'toString')).toBeUndefined();
  });
});

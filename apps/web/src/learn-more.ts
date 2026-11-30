/**
 * A place in the guides a "Learn more" link opens: a page under `docs/guide/`, optionally at one of
 * its headings by the heading's GitHub slug, and what it is about, said to screen readers.
 */
export interface GuideTarget {
  page: string;
  heading?: string;
  topic: string;
}

/**
 * Every "Learn more" link in the app, on eight screens and no others, each to the User guide part
 * that explains its screen. Kept as data so a test can check each page and heading really exists.
 */
export const learnMore = {
  folderAccess: {
    page: 'user/access.md',
    heading: 'see-who-has-access-to-a-folder',
    topic: 'who can see what',
  },
  documentAccess: {
    page: 'user/access.md',
    heading: 'limit-one-document',
    topic: 'who can see what',
  },
  ocrStatus: { page: 'user/ocr.md', heading: 'the-ocr-status', topic: 'the OCR status' },
  aiSuggestions: {
    page: 'user/ai-suggestions.md',
    heading: 'accept-or-reject-a-suggestion',
    topic: 'AI suggestions',
  },
  searchWords: { page: 'user/search.md', heading: 'every-search-key', topic: 'every search key' },
  plugins: { page: 'user/plugins.md', topic: 'plugins' },
  fields: { page: 'user/managing-custom-fields.md', topic: 'managing custom fields' },
  auditLog: { page: 'user/audit-log.md', topic: 'the audit log' },
  email: { page: 'user/email.md', topic: 'email' },
} as const satisfies Record<string, GuideTarget>;

/** The official plugins' details-panel sections with a "Learn more", by plugin and section key. */
const officialSections: Readonly<Record<string, Readonly<Record<string, GuideTarget>>>> = {
  ocr: { ocr: learnMore.ocrStatus },
  ai: { suggestions: learnMore.aiSuggestions },
};

/** Where the "Learn more" of official plugin `plugin`'s section `section` points, if it has one. */
export function officialSectionTarget(plugin: string, section: string): GuideTarget | undefined {
  const sections = Object.hasOwn(officialSections, plugin) ? officialSections[plugin] : undefined;
  return sections && Object.hasOwn(sections, section) ? sections[section] : undefined;
}

import { expect } from 'vitest';
import packageJson from '../../package.json' with { type: 'json' };

/** The text of `html`: tags dropped, entities read back, runs of white space as one space. */
export function textOf(html: string): string {
  return html
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

/**
 * Checks a page's footer reads "PaperStack vX · self-hosted · Licenses · System status", with
 * "Licenses" linking to the Licenses page and "System status" to the status page.
 */
export function expectPublicFooter(html: string): void {
  const footer = /<footer[^>]*>(.*?)<\/footer>/s.exec(html)?.[1] ?? '';
  expect(textOf(footer).trim()).toBe(
    `PaperStack v${packageJson.version} · self-hosted · Licenses · System status`,
  );
  expect(footer).toMatch(/href="\/licenses"[^>]*>Licenses</);
  expect(footer).toMatch(/href="\/status"[^>]*>System status</);
}

import { runInNewContext } from 'node:vm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeApi } from '../../../testing/fake-api';
import { type RunningWeb, startWeb } from '../../../testing/start-web';

/** The text of the first element matching `pattern` (tags stripped), or `undefined`. */
function textOf(html: string, pattern: RegExp): string | undefined {
  const match = pattern.exec(html)?.[1];
  return match
    ?.replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Runs the page's inline head scripts in a bare browser-like sandbox and returns the `<html>` classes. */
function htmlClassesAfterHeadScripts(
  html: string,
  { stored, systemDark }: { stored: Record<string, string>; systemDark: boolean },
): string[] {
  const head = /<head>(.*?)<\/head>/s.exec(html)?.[1] ?? '';
  const classes = new Set<string>();
  const documentElement = {
    classList: {
      toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)),
      contains: (name: string) => classes.has(name),
    },
    style: {} as Record<string, string>,
  };
  const sandbox = {
    document: { documentElement },
    localStorage: { getItem: (key: string) => stored[key] ?? null },
    matchMedia: (query: string) => ({
      matches: query.includes('dark') ? systemDark : false,
    }),
  };
  for (const [, script = ''] of head.matchAll(/<script>(.*?)<\/script>/gs)) {
    runInNewContext(script, sandbox);
  }
  return [...classes].sort();
}

describe('the status page inside the app shell', () => {
  let api: FakeApi;
  let web: RunningWeb;
  let html: string;

  beforeAll(async () => {
    api = await FakeApi.start();
    api.beHealthy('9.8.7-fake');
    web = await startWeb({ API_INTERNAL_URL: api.url });
    html = await (await fetch(`${web.url}/status`)).text();
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it('has a top bar with the PaperStack name and the theme switch, and nothing about any user', () => {
    const header = textOf(html, /<header[^>]*>(.*?)<\/header>/s);

    expect(header).toContain('PaperStack');
    expect(html).toMatch(/<div[^>]*role="group"[^>]*aria-label="Theme"/);
    expect(html).not.toContain('User menu');
  });

  it('has a sidebar with the places to come marked Soon', () => {
    const sidebar = textOf(html, /<aside[^>]*>(.*?)<\/aside>/s) ?? '';

    expect(sidebar).toMatch(/^Documents Tags Inbox Soon/);
    for (const place of ['Inbox', 'Recent', 'Starred']) {
      expect(sidebar).toContain(`${place} Soon`);
    }
    expect(sidebar).not.toContain('Trash');
    expect(html).not.toContain('aria-current="page"');
  });

  it('shows the status rows in the main content', () => {
    const main = /<main[^>]*>(.*?)<\/main>/s.exec(html)?.[1] ?? '';

    expect(main).toContain('System status');
    expect(main.match(/data-check="([^"]+)"/g)).toEqual([
      'data-check="Web"',
      'data-check="API"',
      'data-check="Database"',
      'data-check="Storage"',
      'data-check="Queue server"',
    ]);
  });

  it('says everything is running when every part is up', () => {
    expect(textOf(html, /<main[^>]*>(.*?)<\/main>/s)).toContain('Everything is running');
  });

  it('follows the system theme before the page paints', () => {
    expect(htmlClassesAfterHeadScripts(html, { stored: {}, systemDark: true })).toEqual(['dark']);
    expect(htmlClassesAfterHeadScripts(html, { stored: {}, systemDark: false })).toEqual([]);
  });

  it('applies the theme stored in this browser before the page paints', () => {
    expect(
      htmlClassesAfterHeadScripts(html, { stored: { 'ps-theme': 'light' }, systemDark: true }),
    ).toEqual([]);
    expect(
      htmlClassesAfterHeadScripts(html, { stored: { 'ps-theme': 'dark' }, systemDark: false }),
    ).toEqual(['dark']);
  });

  it('ignores a Reduce transparency choice an older version stored: only the system setting counts', () => {
    const stored = { 'ps-theme': 'light', 'ps-solid': '1' };

    expect(htmlClassesAfterHeadScripts(html, { stored, systemDark: false })).toEqual([]);
  });
});

describe('the status page when storage is down', () => {
  let api: FakeApi;
  let web: RunningWeb;

  beforeAll(async () => {
    api = await FakeApi.start();
    api.beHealthy('9.8.7-fake');
    api.loseStorage();
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it('says something is wrong with storing files', async () => {
    const html = await (await fetch(`${web.url}/status`)).text();
    const main = textOf(html, /<main[^>]*>(.*?)<\/main>/s);

    expect(main).toContain('Something is wrong');
    expect(main).toContain('Storage is not answering');
  });
});

describe('the status page when the api cannot be reached', () => {
  let api: FakeApi;
  let web: RunningWeb;

  beforeAll(async () => {
    api = await FakeApi.start();
    web = await startWeb({ API_INTERNAL_URL: api.url });
    await api.stop();
  });

  afterAll(async () => {
    await web.stop();
  });

  it('says something is wrong', async () => {
    const html = await (await fetch(`${web.url}/status`)).text();

    expect(textOf(html, /<main[^>]*>(.*?)<\/main>/s)).toContain('Something is wrong');
  });
});

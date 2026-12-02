// @vitest-environment node
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { admin, autoTag, tagger } from '@/testing/auto-tag-plugin';
import { PluginPageOn } from '@/testing/plugin-page-on';

// A plugin's page as the server draws it, before it reaches the browser: opened from its address
// (on a reload, or from a link) it is drawn there first, with no `window`.

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, refresh: () => undefined, replace: () => undefined }),
}));

describe("a plugin's page drawn on the server", () => {
  it.each([undefined, 'settings', 'jobs', 'scopes'] as const)(
    'draws it opened on the %s tab (Overview when undefined)',
    (tab) => {
      const drawn = renderToString(<PluginPageOn plugin={autoTag()} tab={tab} person={admin} />);

      expect(drawn).toContain('Auto-tag');
    },
  );

  // The frame is addressed with a one-time code our page then waits to hear back. One drawn on the
  // server would carry the server's code, which the browser keeps as it takes the page over while
  // our page waits for its own: the section would say "Still loading…" for good.
  it('leaves the frame of a sandboxed settings section to the browser', () => {
    const drawn = renderToString(<PluginPageOn plugin={tagger()} tab="settings" person={admin} />);

    expect(drawn).toContain('Auto-tag rules');
    expect(drawn).not.toContain('<iframe');
  });
});

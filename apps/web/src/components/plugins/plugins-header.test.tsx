// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { expectLearnMore } from '@/testing/learn-more';
import { PluginsHeader } from './plugins-header';

afterEach(cleanup);

describe('the Settings → Plugins heading', () => {
  it('names the page and links to the Plugins page of the User guide', () => {
    render(<PluginsHeader />);

    expect(screen.getByRole('heading', { level: 1, name: 'Plugins' })).toBeDefined();
    expectLearnMore(document.body, { topic: 'plugins', page: 'user/plugins.md' });
  });
});

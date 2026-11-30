// The Developer guide's first "Testing your screens" example, run as written: the whole file as
// an author's project has it, importing the SDK by its package name.
// @vitest-environment jsdom
import { sectionProps } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import ui from './ui.js';

afterEach(cleanup);

it('shows Tagged when the call says so', async () => {
  const props = sectionProps({ role: 'viewer', calls: { tagged: { answer: { tagged: true } } } });
  render(<ui.sections.tagged {...props} />);
  expect(await screen.findByText('Tagged')).toBeDefined();
  expect(props.recorded.calls).toEqual([{ name: 'tagged', input: null }]);
});

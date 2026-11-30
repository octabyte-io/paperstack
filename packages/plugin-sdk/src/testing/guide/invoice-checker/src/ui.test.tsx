// @vitest-environment jsdom
import { sectionProps } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import ui from './ui.js';

afterEach(cleanup);

it('shows Invoice when the call says so', async () => {
  const props = sectionProps({ calls: { invoice: { answer: { invoice: true } } } });
  render(<ui.sections.invoice {...props} />);
  expect(await screen.findByText('Invoice')).toBeDefined();
});

it('shows the message when the call fails', async () => {
  const failure = { code: 'plugin_unavailable', message: 'Try again' };
  const props = sectionProps({ calls: { invoice: { failure } } });
  render(<ui.sections.invoice {...props} />);
  expect(await screen.findByText('Try again')).toBeDefined();
});

// @vitest-environment jsdom
// The Testing Library recipe of "Testing your screens" in the Developer guide, run as written, on
// the PDF tagger's section (its first example is ui-start.test.tsx).
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { createTestEnvironment, sectionProps } from '@octabyte-io/paperstack-plugin-sdk/testing';
import manifest from '../manifest.json' with { type: 'json' };
import plugin from './index.js';
import ui from './ui.js';

afterEach(cleanup);

it('shows the message when the call fails', async () => {
  const failure = { code: 'plugin_unavailable', message: 'Try again' };
  const props = sectionProps({ calls: { tagged: { failure } } });
  render(<ui.sections.tagged {...props} />);
  expect(await screen.findByText('Try again')).toBeDefined();
});

it('draws its tab with a section’s props', async () => {
  const props = sectionProps({ point: 'tab', calls: { tagged: { answer: { tagged: false } } } });
  render(<ui.tabs.details {...props} />);
  expect(await screen.findByText('Not tagged')).toBeDefined();
});

it('draws its settings section on no document, refusing a document call there', async () => {
  const calls = { count: { answer: { tagged: 2 } } };
  const props = sectionProps({ point: 'settings', manifest, calls });
  render(<ui.settingsSections.overview {...props} />);
  expect(await screen.findByText('2 documents tagged')).toBeDefined();
  expect(await props.call('tagged', null)).toMatchObject({ ok: false, code: 'not_allowed' });
});

it('draws the section with its real call, as the person looking', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const file = new File(['%PDF-1.7'], 'Invoice.pdf', { type: 'application/pdf' });
  const { id } = await ps.person.documents.upload({ body: { file } });
  await ps.settle();
  const document = { id, title: 'Invoice', extension: 'pdf', folderId: null, tagIds: [] };
  render(<ui.sections.tagged {...sectionProps({ env: ps, role: 'viewer', document })} />);
  expect(await screen.findByText('Tagged')).toBeDefined();
});

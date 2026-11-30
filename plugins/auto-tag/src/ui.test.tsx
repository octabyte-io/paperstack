// @vitest-environment jsdom
// Auto-tag's screen, tested as a plugin author tests theirs: the section is drawn with
// `sectionProps()` and Testing Library. Given the test environment, its calls run auto-tag's real
// call against the real server side, so what it shows was read for real.

import {
  createTestEnvironment,
  sectionProps,
  type TestEnvironment,
} from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import autoTag from './index.js';
import manifest from '../manifest.json' with { type: 'json' };
import ui from './ui.js';

afterEach(cleanup);

// PGlite starts slowly, the first time in a test file most of all.
const slow = { timeout: 60_000 };

const ReasonSection = ui.sections.reason;

/** Scan.pdf uploaded by the Owner and tagged by auto-tag, as the section's document snapshot. */
async function taggedScan(ps: TestEnvironment) {
  const file = new File(['made up'], 'Scan.pdf', { type: 'application/pdf' });
  const { id } = await ps.person.documents.upload({ body: { file } });
  await ps.settle();
  const { tags } = await ps.person.documents.get({ path: { id } });
  return { id, title: 'Scan', extension: 'pdf', folderId: null, tagIds: tags.map((t) => t.id) };
}

describe("auto-tag's Auto-tag section", slow, () => {
  it('shows a viewer the tag auto-tag added and why, read from its records', async () => {
    await using ps = await createTestEnvironment({
      plugin: autoTag,
      manifest,
      settings: { pdfTag: 'Papers' },
    });
    const document = await taggedScan(ps);

    const props = sectionProps({ env: ps, role: 'viewer', document });
    render(<ReasonSection {...props} />);

    expect(await screen.findByText('File type is PDF')).toBeDefined();
    expect(screen.getByText('Papers')).toBeDefined();
    expect(props.recorded.calls).toEqual([{ name: 'reason', input: null }]);
  });

  it('says so plainly when it hasn’t tagged the file', async () => {
    const props = sectionProps({ calls: { reason: { answer: { tag: null, reason: null } } } });
    render(<ReasonSection {...props} />);

    expect(await screen.findByText('Auto-tag hasn’t tagged this file by its type.')).toBeDefined();
  });

  it('says it can’t read an answer that isn’t a tag and a reason', async () => {
    const props = sectionProps({ calls: { reason: { answer: { tag: 7 } } } });
    render(<ReasonSection {...props} />);

    expect(await screen.findByText('Auto-tag’s answer couldn’t be read.')).toBeDefined();
  });

  it('shows why when the reason can’t be read', async () => {
    const props = sectionProps({
      calls: {
        reason: {
          failure: {
            code: 'plugin_unavailable',
            message: 'Auto-tag by file type can’t answer right now, try again',
          },
        },
      },
    });
    render(<ReasonSection {...props} />);

    expect(
      await screen.findByText('Auto-tag by file type can’t answer right now, try again'),
    ).toBeDefined();
  });
});

const HistoryTab = ui.tabs.history;

describe("auto-tag's Auto-tag history tab", slow, () => {
  it('shows a viewer the tag auto-tag added, read from its records', async () => {
    await using ps = await createTestEnvironment({ plugin: autoTag, manifest });
    const document = await taggedScan(ps);

    const props = sectionProps({ env: ps, point: 'tab', role: 'viewer', document });
    render(<HistoryTab {...props} />);

    const list = await screen.findByRole('list', { name: 'Auto-tag history' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((row) => row.textContent),
    ).toEqual([expect.stringMatching(/^Version 1PDFFile type is PDF/u)]);
  });

  it('says it can’t read an answer that isn’t a list of records', async () => {
    const props = sectionProps({
      point: 'tab',
      calls: { history: { answer: { records: [{ tagName: 1 }] } } },
    });
    render(<HistoryTab {...props} />);

    expect(await screen.findByText('Auto-tag’s answer couldn’t be read.')).toBeDefined();
  });

  it('lists each tag it added, newest first, with its version or “—”, reason and date', async () => {
    const props = sectionProps({
      point: 'tab',
      calls: {
        history: {
          answer: {
            records: [
              {
                versionNumber: 2,
                tagName: 'Image',
                reason: 'File type is Image',
                taggedAt: '2026-03-04T10:00:00.000Z',
              },
              {
                versionNumber: null,
                tagName: 'PDF',
                reason: 'File type is PDF',
                taggedAt: '2026-01-02T10:00:00.000Z',
              },
            ],
          },
        },
      },
    });
    render(<HistoryTab {...props} />);

    const rows = within(await screen.findByRole('list', { name: 'Auto-tag history' })).getAllByRole(
      'listitem',
    );
    expect(rows.map((row) => row.textContent)).toEqual([
      'Version 2ImageFile type is ImageMar 4, 2026',
      '—PDFFile type is PDFJan 2, 2026',
    ]);
    expect(screen.queryByRole('button')).toBeNull();
    expect(props.recorded.calls).toEqual([{ name: 'history', input: null }]);
  });

  it('shows “—” for a record an older auto-tag answers with no version at all', async () => {
    const record = { tagName: 'PDF', reason: 'File type is PDF', taggedAt: '2026-01-02T10:00:00Z' };
    const props = sectionProps({
      point: 'tab',
      calls: { history: { answer: { records: [record] } } },
    });
    render(<HistoryTab {...props} />);

    const rows = within(await screen.findByRole('list', { name: 'Auto-tag history' })).getAllByRole(
      'listitem',
    );
    expect(rows.map((row) => row.textContent)).toEqual(['—PDFFile type is PDFJan 2, 2026']);
  });

  it('says so plainly when it hasn’t tagged the document', async () => {
    const props = sectionProps({ point: 'tab', calls: { history: { answer: { records: [] } } } });
    render(<HistoryTab {...props} />);

    expect(await screen.findByText('Auto-tag hasn’t tagged this document.')).toBeDefined();
  });
});

const RulesSection = ui.settingsSections.rules;

const rules = {
  tagByFileType: true,
  groups: [
    { group: 'pdf', label: 'PDF', fileTypes: '.pdf', tagName: 'PDF', color: 'red', added: 3 },
    {
      group: 'word',
      label: 'Word',
      fileTypes: '.doc, .docx, .odt',
      tagName: 'Letters',
      color: 'teal',
      added: 0,
    },
  ],
};

/** The text of each rule row the settings section shows. */
const ruleRows = () =>
  within(screen.getByRole('list', { name: 'Auto-tag rules' }))
    .getAllByRole('listitem')
    .map((row) => row.textContent);

describe("auto-tag's settings section", slow, () => {
  it('shows an admin its real rules and counts, then clears its history for real', async () => {
    await using ps = await createTestEnvironment({
      plugin: autoTag,
      manifest,
      settings: { pdfTag: 'Papers' },
    });
    await taggedScan(ps);

    const props = sectionProps({ env: ps, point: 'settings' });
    render(<RulesSection {...props} />);
    expect(await screen.findByText('Tagging new documents: on')).toBeDefined();
    expect(ruleRows()).toContain('PDF: .pdfPapers1 added');

    fireEvent.click(screen.getByRole('button', { name: 'Clear auto-tag history' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, clear history' }));

    await waitFor(() => {
      expect(ruleRows()).toContain('PDF: .pdfPapers0 added');
    });
    expect(props.recorded.toasts).toEqual(['Cleared 1 record']);
  });

  it('previews its rules: tagging on, then each group’s file types, tag and count', async () => {
    const props = sectionProps({
      point: 'settings',
      manifest,
      calls: { rules: { answer: rules } },
    });
    render(<RulesSection {...props} />);

    expect(await screen.findByText('Tagging new documents: on')).toBeDefined();
    const rows = within(screen.getByRole('list', { name: 'Auto-tag rules' })).getAllByRole(
      'listitem',
    );
    expect(rows.map((row) => row.textContent)).toEqual([
      'PDF: .pdfPDF3 added',
      'Word: .doc, .docx, .odtLetters0 added',
    ]);
  });

  it('asks before clearing its history, then clears it, says so and reads the counts again', async () => {
    const props = sectionProps({
      point: 'settings',
      role: 'owner',
      calls: {
        rules: { answer: rules },
        'clear-history': { answer: { message: 'Cleared 3 records' } },
      },
    });
    render(<RulesSection {...props} />);
    await screen.findByText('Tagging new documents: on');

    fireEvent.click(screen.getByRole('button', { name: 'Clear auto-tag history' }));
    expect(props.recorded.calls.map(({ name }) => name)).toEqual(['rules']);
    expect(screen.getByRole('group', { name: 'Clear auto-tag history?' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, clear history' }));

    await waitFor(() => {
      expect(props.recorded.calls.map(({ name }) => name)).toEqual([
        'rules',
        'clear-history',
        'rules',
      ]);
    });
    expect(props.recorded.toasts).toEqual(['Cleared 3 records']);
  });

  it('clears nothing when the person backs out', async () => {
    const props = sectionProps({
      point: 'settings',
      role: 'owner',
      calls: { rules: { answer: rules } },
    });
    render(<RulesSection {...props} />);
    await screen.findByText('Tagging new documents: on');

    fireEvent.click(screen.getByRole('button', { name: 'Clear auto-tag history' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep history' }));

    expect(props.recorded.calls.map(({ name }) => name)).toEqual(['rules']);
  });
});

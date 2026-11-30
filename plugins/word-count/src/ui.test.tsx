// @vitest-environment jsdom
// Word count's screen, tested as a plugin author tests theirs: the section is drawn with
// `sectionProps()` and Testing Library, its `api` reading the test environment's file text as the
// person looking, so what it shows was read for real.
import {
  createTestEnvironment,
  sectionProps,
  type TestEnvironment,
} from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import wordCount from './index.js';
import manifest from '../manifest.json' with { type: 'json' };
import ui from './ui.js';
import { wordsLine } from './words.js';

afterEach(cleanup);

const CountSection = ui.sections.count;

/** Invoice.pdf uploaded by the Owner, as the section's document snapshot. */
async function invoice(ps: TestEnvironment, name = 'Invoice.pdf') {
  const file = new File(['%PDF-1.7'], name, { type: 'application/pdf' });
  const { id } = await ps.person.documents.upload({ body: { file } });
  return { id, title: name.replace(/\.pdf$/u, ''), extension: 'pdf', folderId: null, tagIds: [] };
}

describe("Word count's section", () => {
  it('counts the words of the file text, in the person’s language', async () => {
    await using ps = await createTestEnvironment({ plugin: wordCount, manifest });
    const document = await invoice(ps);
    ps.setText(document.id, 'Invoice 42, due in March. '.repeat(248));
    const props = sectionProps({ env: ps, role: 'viewer', document });

    render(<CountSection {...props} />);

    expect(screen.getByText('Counting…')).toBeDefined();
    expect(await screen.findByText('1,240 words')).toBeDefined();
  });

  it('writes the number as the person’s language does', async () => {
    await using ps = await createTestEnvironment({ plugin: wordCount, manifest });
    const document = await invoice(ps);
    ps.setText(document.id, 'Rechnung '.repeat(1240));
    const props = sectionProps({ env: ps, document, person: { language: 'de-DE' } });

    render(<CountSection {...props} />);

    expect(await screen.findByText('1.240 words')).toBeDefined();
  });

  it('says one word as one word', async () => {
    await using ps = await createTestEnvironment({ plugin: wordCount, manifest });
    const document = await invoice(ps);
    ps.setText(document.id, '  Invoice!  ');

    render(<CountSection {...sectionProps({ env: ps, document })} />);

    expect(await screen.findByText('1 word')).toBeDefined();
  });

  it('says “At least” for a file text cut at its million characters', async () => {
    await using ps = await createTestEnvironment({ plugin: wordCount, manifest });
    const document = await invoice(ps);
    // 1,000,005 characters: the first million hold 200,000 whole words.
    ps.setText(document.id, 'word '.repeat(200_001));

    render(<CountSection {...sectionProps({ env: ps, document })} />);

    expect(await screen.findByText('At least 200,000 words')).toBeDefined();
  });

  it('says the file hasn’t been read yet, and doesn’t ask again by itself', async () => {
    await using ps = await createTestEnvironment({ plugin: wordCount, manifest });
    const document = await invoice(ps);

    render(<CountSection {...sectionProps({ env: ps, document })} />);

    expect(
      await screen.findByText('This file hasn’t been read yet. Check back in a moment.'),
    ).toBeDefined();
  });

  it('says no words were found in a file text with none, such as a scanned page’s', async () => {
    await using ps = await createTestEnvironment({ plugin: wordCount, manifest });
    const document = await invoice(ps);
    ps.setText(document.id, ' \n — … \n ');

    render(<CountSection {...sectionProps({ env: ps, document })} />);

    expect(
      await screen.findByText('No words found in this file (for example a scanned page)'),
    ).toBeDefined();
  });

  it('says it can’t see a limited document, even to the Owner', async () => {
    await using ps = await createTestEnvironment({ plugin: wordCount, manifest });
    const document = await invoice(ps);
    ps.setText(document.id, 'Private notes');
    await ps.person.access.setDocumentLimited({
      path: { id: document.id },
      body: { limited: true },
    });

    render(<CountSection {...sectionProps({ env: ps, role: 'owner', document })} />);

    expect(
      await screen.findByText(
        'Word count can’t see this document: it is limited, or in a limited folder.',
      ),
    ).toBeDefined();
  });

  it('counts again for a new document snapshot, such as another document opened', async () => {
    await using ps = await createTestEnvironment({ plugin: wordCount, manifest });
    const first = await invoice(ps);
    const second = await invoice(ps, 'Receipt.pdf');
    ps.setText(first.id, 'One two three');
    ps.setText(second.id, 'One two three four five');
    const props = sectionProps({ env: ps, document: first });
    const { rerender } = render(<CountSection {...props} />);
    expect(await screen.findByText('3 words')).toBeDefined();

    rerender(<CountSection {...props} document={second} />);

    expect(await screen.findByText('5 words')).toBeDefined();
  });
});

describe('the words line', () => {
  it('says the words couldn’t be read when reading the file failed', () => {
    expect(
      wordsLine({ versionNumber: 1, state: 'failed', text: '', cut: false, pluginTexts: [] }, 'en'),
    ).toBe('Couldn’t read the words in this file');
  });

  it('counts words of a language with no spaces between them', () => {
    expect(
      wordsLine(
        { versionNumber: 1, state: 'read', text: '我们今天去学校', cut: false, pluginTexts: [] },
        'zh',
      ),
    ).toMatch(/^[2-9] words$/);
  });
});

// @vitest-environment jsdom
// OCR's "Languages on this server" box on its settings page, tested as a plugin author tests a
// settings section: drawn with `sectionProps()` and Testing Library, the `languages` call's answer
// set, or (once) run for real against the test computer's own Tesseract.
import {
  createTestEnvironment,
  sectionProps,
  type SetAnswer,
} from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import manifest from '../manifest.json' with { type: 'json' };
import { expectTesseract } from '../testing/tesseract.js';
import ocr from './index.js';
import ui from './ui.js';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset['theme'];
});

const LanguagesSection = ui.settingsSections.languages;

/** A `languages` answer: English and German built in, with `changes` made to it. */
const languagesAnswer = (changes: Record<string, unknown> = {}) => ({
  installed: [
    { code: 'eng', name: 'English', kind: 'built_in' },
    { code: 'deu', name: 'German', kind: 'built_in' },
  ],
  unknownFiles: [],
  missing: [],
  ...changes,
});

/** The box drawn with the `languages` call answering `answer`. */
function drawn(answer: SetAnswer) {
  const props = sectionProps({ point: 'settings', manifest, calls: { languages: answer } });
  render(<LanguagesSection {...props} />);
  return props;
}

/** The chips' texts, in order. */
const chips = async () =>
  within(await screen.findByRole('list', { name: 'Installed languages' }))
    .getAllByRole('listitem')
    .map((chip) => chip.textContent);

const howTo =
  'To add a language, copy its .traineddata file into the ocr-languages folder and restart the worker';

describe("OCR's Languages on this server box", () => {
  it('shows each installed language as a chip, tagged Built in or Added, and how to add one', async () => {
    drawn({
      answer: languagesAnswer({
        installed: [
          { code: 'eng', name: 'English', kind: 'built_in' },
          { code: 'pol', name: 'Polish', kind: 'added' },
        ],
      }),
    });

    expect(await chips()).toEqual(['English · Built in', 'Polish · Added']);
    expect(screen.getByText((_, element) => element?.textContent === howTo)).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says “Checking…” while the call is out', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const props = sectionProps({ point: 'settings', manifest });
    render(
      <LanguagesSection
        {...props}
        call={() =>
          new Promise((resolve) => {
            answer = () => {
              resolve({ ok: true, answer: languagesAnswer() });
            };
          })
        }
      />,
    );

    expect(screen.getByText('Checking…')).toBeDefined();
    answer(undefined);
    expect(await chips()).toEqual(['English · Built in', 'German · Built in']);
    expect(screen.queryByText('Checking…')).toBeNull();
  });

  it('notes each file that isn’t a known language, one quiet line each', async () => {
    drawn({
      answer: languagesAnswer({ unknownFiles: ['pol_custom.traineddata', 'x.traineddata'] }),
    });

    expect(
      await screen.findByText('Not a known language, can’t be ticked: pol_custom.traineddata'),
    ).toBeDefined();
    expect(screen.getByText('Not a known language, can’t be ticked: x.traineddata')).toBeDefined();
  });

  it('warns in amber, at the top, once per ticked language that isn’t installed', async () => {
    drawn({
      answer: languagesAnswer({
        missing: [
          { code: 'ell', name: 'Greek' },
          { code: 'pol', name: 'Polish' },
        ],
      }),
    });

    await chips();
    const warnings = screen.getAllByRole('alert').map((alert) => alert.textContent);
    expect(warnings).toEqual([
      'Greek is ticked but isn’t installed on this server. Documents will fail to read until you add it.',
      'Polish is ticked but isn’t installed on this server. Documents will fail to read until you add it.',
    ]);
    const first = screen.getAllByRole('alert')[0];
    const list = screen.getByRole('list', { name: 'Installed languages' });
    expect(first?.compareDocumentPosition(list)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('says “Couldn’t load” when the call fails', async () => {
    drawn({ failure: { code: 'plugin_call_failed', message: 'OCR couldn’t answer.' } });

    expect(await screen.findByText('Couldn’t load')).toBeDefined();
  });

  it('says “Couldn’t load” when the answer can’t be read', async () => {
    drawn({ answer: { installed: 'English' } });

    expect(await screen.findByText('Couldn’t load')).toBeDefined();
  });

  it.each(['light', 'dark'])(
    'draws in %s mode with the page’s theme colours only',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({
        answer: languagesAnswer({
          unknownFiles: ['pol_custom.traineddata'],
          missing: [{ code: 'pol', name: 'Polish' }],
        }),
      });
      await chips();

      const colours = [...document.body.querySelectorAll<HTMLElement>('[style]')].flatMap(
        (element) =>
          ['color', 'background', 'background-color', 'border-color']
            .map((name) => element.style.getPropertyValue(name))
            .filter((value) => value !== ''),
      );
      expect(colours.length).toBeGreaterThan(0);
      for (const colour of colours) expect(colour).toMatch(/^var\(--[\w-]+\)$/u);
    },
  );

  it(
    'shows the real languages of this computer’s Tesseract, English built in',
    { timeout: 60_000 },
    async () => {
      await expectTesseract();
      await using ps = await createTestEnvironment({ plugin: ocr, manifest });
      const props = sectionProps({ env: ps, point: 'settings' });
      render(<LanguagesSection {...props} />);

      expect(await chips()).toContain('English · Built in');
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );
});

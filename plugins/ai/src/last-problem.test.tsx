// @vitest-environment jsdom
// The "Last problem" line in AI's Connection box, run for real on the test environment against the
// fake AI server: a run failing on a settings problem sets it, the box shows it in PaperStack's own
// words (never the provider's) in the viewer's time zone, and it goes once a Test connection the
// provider answers clears it. Only Owners and Admins may read it, through the box's `connection`
// settings call. When the problem is kept, hidden and cleared is in `settings-problem.test.ts`.
import { sectionProps, type TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  connectionOf,
  fakeSettings,
  invoiceAnswer,
  slow,
  startAi,
  suggestedUpload,
} from '../testing/ai.js';
import {
  type FakeAiServer,
  type FakeAnswer,
  startFakeAiServer,
} from '../testing/fake-ai-server.js';
import ui from './ui.js';

const ConnectionSection = ui.settingsSections.connection;

let fake: FakeAiServer;
let ps: TestEnvironment;

beforeEach(async () => {
  fake = await startFakeAiServer();
  ps = await startAi({ settings: fakeSettings(fake.address) });
});

afterEach(async () => {
  cleanup();
  await ps.close();
  await fake[Symbol.asyncDispose]();
});

/** Lets AI suggest for a new invoice while the fake answers `answer`. */
async function runAnswered(answer: FakeAnswer) {
  fake.answerWith(answer);
  await suggestedUpload(ps);
}

/** Draws the Connection box for the Owner, and waits for its status line. */
async function drawn() {
  render(<ConnectionSection {...sectionProps({ env: ps, point: 'settings' })} />);
  await screen.findByRole('status');
}

/** The "Last problem" line, if the box shows one. */
const lastProblem = () =>
  [...document.querySelectorAll('p')]
    .map(({ textContent }) => textContent)
    .find((text) => text.startsWith('Last problem:')) ?? null;

/** "3 Nov, 10:14": a day, a short month and a time to the minute. */
const when = String.raw`\d{1,2} [A-Z][a-z]{2,3}, \d{2}:\d{2}`;

describe('the “Last problem” line', slow, () => {
  it('shows a refused key in PaperStack’s own words, never the provider’s', async () => {
    await runAnswered('keyRefused');

    await drawn();

    expect(lastProblem()).toMatch(
      new RegExp(`^Last problem: ${when}: Your API key was refused\\.$`, 'u'),
    );
    expect(document.body.textContent).not.toMatch(/Incorrect API key|An Owner or Admin/u);
  });

  it.each<[string, FakeAnswer, string]>([
    [
      'an account out of credit',
      'outOfCredit',
      'Your AI account is out of credit or reached its spending limit. Top it up with your provider, then try again.',
    ],
    ['an unknown model', 'unknownModel', 'The model “llama3.2” wasn’t found.'],
    [
      'a server that can’t give checked answers',
      'schemaRejected',
      'This server or model can’t give checked answers.',
    ],
  ])('shows %s', async (_, answer, sentence) => {
    await runAnswered(answer);

    await drawn();

    expect(lastProblem()).toMatch(new RegExp(`^Last problem: ${when}: `, 'u'));
    expect(lastProblem()?.endsWith(`: ${sentence}`)).toBe(true);
  });

  it('shows nothing while there is no settings problem', async () => {
    await runAnswered({ answer: invoiceAnswer });

    await drawn();

    expect(lastProblem()).toBeNull();
  });

  it('goes once a Test connection the provider answers clears it', async () => {
    await runAnswered('keyRefused');
    fake.answerWith({ answer: { ok: true } });
    await drawn();
    expect(lastProblem()).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
    await screen.findByText('Connected: llama3.2 answered.');
    cleanup();
    await drawn();

    expect(lastProblem()).toBeNull();
  });

  it('is read by Owners and Admins only', async () => {
    await runAnswered('keyRefused');
    const admin = await ps.addPerson({ name: 'Omar Ali', role: 'admin' });
    const member = await ps.addPerson({ name: 'Ali Khan', role: 'member' });

    expect(await connectionOf(ps, admin)).toMatchObject({
      lastProblem: { line: 'Your API key was refused.' },
    });
    await expect(connectionOf(ps, member)).rejects.toMatchObject({ code: 'not_allowed' });
  });
});

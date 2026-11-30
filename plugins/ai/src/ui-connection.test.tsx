// @vitest-environment jsdom
// AI's "Connection" box on its settings page, tested as a plugin author tests a settings section:
// drawn with `sectionProps()` and Testing Library, the `connection` call's answer set, or (once)
// run for real on the test environment.
import {
  createTestEnvironment,
  sectionProps,
  type SetAnswer,
} from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import manifest from '../manifest.json' with { type: 'json' };
import { slow } from '../testing/ai.js';
import ai from './index.js';
import ui from './ui.js';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset['theme'];
});

// The viewer's time zone, for the time of the last problem.
process.env.TZ = 'Europe/Berlin';

const ConnectionSection = ui.settingsSections.connection;

/** A `connection` answer: OpenAI set up, with `changes` made to it. */
const connectionAnswer = (changes: Record<string, unknown> = {}) => ({
  setUp: true,
  provider: 'openai',
  model: 'gpt-6-luna',
  missing: null,
  ...changes,
});

/** The box drawn with the `connection` call answering `answer`, and `test-connection` `tested`. */
function drawn(answer: SetAnswer, tested?: SetAnswer) {
  const calls = { connection: answer, ...(tested && { 'test-connection': tested }) };
  const props = sectionProps({ point: 'settings', manifest, calls });
  render(<ConnectionSection {...props} />);
  return props;
}

const testButton = () => screen.queryByRole('button', { name: 'Test connection' });

/** The box's one line, once the call has answered. */
const line = async () => (await screen.findByRole('status')).textContent;

describe("AI's Connection box", () => {
  it('says AI is set up with OpenAI and which model it uses', async () => {
    drawn({ answer: connectionAnswer() });

    expect(await line()).toBe('Set up: OpenAI, model gpt-6-luna.');
  });

  it('says AI is set up with the other server and its model', async () => {
    drawn({ answer: connectionAnswer({ provider: 'other', model: 'llama3.2' }) });

    expect(await line()).toBe('Set up: Other OpenAI-compatible server, model llama3.2.');
  });

  it('says OpenAI isn’t set up yet, naming the missing key', async () => {
    drawn({ answer: connectionAnswer({ setUp: false, missing: 'apiKey' }) });

    expect(await line()).toBe(
      'Not set up yet: OpenAI needs an API key. Nothing is sent to the AI until it is saved.',
    );
  });

  it('says the other server isn’t set up yet, naming the missing address', async () => {
    drawn({ answer: connectionAnswer({ provider: 'other', setUp: false, missing: 'address' }) });

    expect(await line()).toBe(
      'Not set up yet: Other server needs a server address. Nothing is sent to the AI until it is saved.',
    );
  });

  it('offers Test connection once set up, and answers its one plain line', async () => {
    const props = drawn(
      { answer: connectionAnswer() },
      { answer: { connected: true, line: 'Connected: gpt-6-luna answered.' } },
    );
    await line();
    expect(props.recorded.calls).toHaveLength(1);

    fireEvent.click(testButton() as HTMLElement);

    expect(await screen.findByText('Connected: gpt-6-luna answered.')).toBeDefined();
    expect(props.recorded.calls.map(({ name }) => name)).toEqual(['connection', 'test-connection']);
  });

  it('shows a failed test’s line, and tests again on another press', async () => {
    drawn(
      { answer: connectionAnswer() },
      { answer: { connected: false, line: 'The key was refused.' } },
    );
    await line();

    fireEvent.click(testButton() as HTMLElement);
    expect(await screen.findByText('The key was refused.')).toBeDefined();
    expect(testButton()?.hasAttribute('disabled')).toBe(false);
  });

  it('says “Testing…” while the test is out, the button off', async () => {
    let answer: () => void = () => undefined;
    const props = sectionProps({ point: 'settings', manifest });
    const call = (name: string) =>
      name === 'connection'
        ? Promise.resolve({ ok: true as const, answer: connectionAnswer() })
        : new Promise<{ ok: true; answer: unknown }>((resolve) => {
            answer = () => {
              resolve({
                ok: true,
                answer: { connected: true, line: 'Connected: gpt-6-luna answered.' },
              });
            };
          });
    render(<ConnectionSection {...props} call={call as typeof props.call} />);
    await line();

    fireEvent.click(testButton() as HTMLElement);

    expect(await screen.findByText('Testing…')).toBeDefined();
    expect(testButton()?.hasAttribute('disabled')).toBe(true);
    answer();
    expect(await screen.findByText('Connected: gpt-6-luna answered.')).toBeDefined();
  });

  it('says “Couldn’t test the connection.” when the test call fails', async () => {
    drawn(
      { answer: connectionAnswer() },
      { failure: { code: 'plugin_call_timed_out', message: 'AI took longer than 10 seconds.' } },
    );
    await line();

    fireEvent.click(testButton() as HTMLElement);

    expect(await screen.findByText('Couldn’t test the connection.')).toBeDefined();
  });

  it('shows the last problem between the status line and Test connection, in the viewer’s time zone', async () => {
    drawn({
      answer: connectionAnswer({
        lastProblem: { line: 'Your API key was refused.', at: '2026-11-03T09:14:00.000Z' },
      }),
    });
    await line();

    const shown = [...document.querySelectorAll('p')].map(({ textContent }) => textContent);
    expect(shown[1]).toBe('Last problem: 3 Nov, 10:14: Your API key was refused.');
    expect(
      screen.getByText('Last problem:').compareDocumentPosition(testButton() as HTMLElement) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('shows no last problem when there is none', async () => {
    drawn({ answer: connectionAnswer({ lastProblem: null }) });
    await line();

    expect(screen.queryByText('Last problem:')).toBeNull();
  });

  it('offers no Test connection until set up', async () => {
    drawn({ answer: connectionAnswer({ setUp: false, missing: 'apiKey' }) });
    await line();

    expect(testButton()).toBeNull();
  });

  it('says “Checking…” while the call is out', async () => {
    let answer: () => void = () => undefined;
    const props = sectionProps({ point: 'settings', manifest });
    render(
      <ConnectionSection
        {...props}
        call={() =>
          new Promise((resolve) => {
            answer = () => {
              resolve({ ok: true, answer: connectionAnswer() });
            };
          })
        }
      />,
    );

    expect(screen.getByText('Checking…')).toBeDefined();
    answer();
    expect(await line()).toBe('Set up: OpenAI, model gpt-6-luna.');
  });

  it('says “Couldn’t load” when the call fails, or its answer can’t be read', async () => {
    drawn({ failure: { code: 'plugin_call_failed', message: 'AI couldn’t answer.' } });
    expect(await screen.findByText('Couldn’t load')).toBeDefined();
    cleanup();

    drawn({ answer: { setUp: 'yes' } });
    expect(await screen.findByText('Couldn’t load')).toBeDefined();
  });

  it.each(['light', 'dark'])(
    'draws in %s mode with the page’s theme colours only',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn(
        {
          answer: connectionAnswer({
            lastProblem: { line: 'Your API key was refused.', at: '2026-11-03T09:14:00.000Z' },
          }),
        },
        { answer: { connected: false, line: 'The key was refused.' } },
      );
      await line();
      fireEvent.click(testButton() as HTMLElement);
      await screen.findByText('The key was refused.');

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

  it('shows what the real call answers on the test environment', slow, async () => {
    await using ps = await createTestEnvironment({ plugin: ai, manifest });
    render(<ConnectionSection {...sectionProps({ env: ps, point: 'settings' })} />);

    expect(await line()).toBe(
      'Not set up yet: OpenAI needs an API key. Nothing is sent to the AI until it is saved.',
    );
  });
});

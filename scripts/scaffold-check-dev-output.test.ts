import { describe, expect, it } from 'vitest';

import { DevOutput, restartProblem } from './scaffold-check-dev-output.ts';

describe('DevOutput', () => {
  it('finds a line printed after it started waiting, even when it came in pieces', async () => {
    const output = new DevOutput();
    const found = output.waitFor(/^Press Ctrl\+C to stop$/, { what: 'the ready block', ms: 1000 });
    output.add('Starting PaperStack 0.2.0…\nPress Ctrl');
    output.add('+C to stop\n');

    expect(await found).toBe(1);
  });

  it('looks only at the lines from the mark on', async () => {
    const output = new DevOutput();
    output.add('Ready in 3.1 s\n');
    const mark = output.mark();
    const found = output.waitFor(/^Ready in /, { what: 'the restart', ms: 1000, from: mark });
    output.add('Restarting worker…\nReady in 1.2 s\n');

    expect(await found).toBe(2);
  });

  it('fails naming what it waited for and the last lines when the line never comes', async () => {
    const output = new DevOutput();
    output.add('Starting PaperStack 0.2.0…\n');

    await expect(
      output.waitFor('[my-plugin] New document: Invoice', { what: 'the plugin’s line', ms: 50 }),
    ).rejects.toThrow(
      'the plugin’s line: no line "[my-plugin] New document: Invoice" within 0.05 s. npm run dev printed last:\n' +
        'Starting PaperStack 0.2.0…',
    );
  });

  it('fails at once when npm run dev ends before the line comes', async () => {
    const output = new DevOutput();
    const found = output.waitFor('Press Ctrl+C to stop', { what: 'the ready block', ms: 60_000 });
    output.add("PaperStack 0.2.0 isn't published\n");
    output.ended(1);

    await expect(found).rejects.toThrow(
      'the ready block: npm run dev ended with 1 before printing "Press Ctrl+C to stop". npm run dev printed last:\n' +
        "PaperStack 0.2.0 isn't published",
    );
  });
});

describe('restartProblem', () => {
  it('finds nothing wrong when only the expected containers restarted', () => {
    expect(restartProblem(['Rebuilt in 0.4 s', 'Restarting worker…'], 'worker')).toBeUndefined();
    expect(
      restartProblem(['Rebuilt in 0.4 s', 'Restarting api and worker…'], 'api-and-worker'),
    ).toBeUndefined();
  });

  it('names the restart that came instead of the expected one', () => {
    expect(restartProblem(['Restarting api and worker…'], 'worker')).toBe(
      'expected "Restarting worker…" only, but npm run dev printed "Restarting api and worker…"',
    );
    expect(restartProblem(['Rebuilt in 0.4 s'], 'api-and-worker')).toBe(
      'expected "Restarting api and worker…" only, but npm run dev printed no restart',
    );
  });

  it('refuses a second restart', () => {
    expect(restartProblem(['Restarting worker…', 'Restarting worker…'], 'worker')).toBe(
      'expected "Restarting worker…" only, but npm run dev printed "Restarting worker…", "Restarting worker…"',
    );
  });
});

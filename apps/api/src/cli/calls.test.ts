import { describe, expect, it } from 'vitest';
import { runCommand } from '../testing/fake-terminal.js';
import { commandCalls, paperstackCallProblem } from './calls.js';

// The "is this call right?" check the docs checks put each guide's `paperstack` lines through: it
// answers what `paperstack` itself refuses as a wrong call, before it runs anything.

const env = { DATABASE_URL: 'postgres://localhost/never-reached' };

/** The detail `paperstack` refuses `args` with as a wrong call, or nothing when it runs them. */
async function refusalOf(args: string[]): Promise<string | undefined> {
  const { code, err } = await runCommand([...args, '--json'], env);
  if (code !== 2) return undefined;
  return (JSON.parse(err[0] ?? '{}') as { detail: string }).detail;
}

describe('the paperstack call check', () => {
  it.each([
    [['plugin', 'list']],
    [['plugin', 'enable', 'ocr', '--as', 'sara@example.com', '--approve=documents:read']],
    [['plugin', 'settings', 'ocr', '--set', 'languages=eng,deu', '--as', 'sara@example.com']],
    [['restore', '--check', '-']],
    [['export', '--as', 'sara@example.com', '--folder', 'Invoices 2026', '--output', '-']],
    [['reset-password', 'owner@example.com']],
    [['--help']],
    [['--version']],
    [['plugin', '--help']],
    [['backup', '--help']],
  ])('passes a right call: %j', (args) => {
    expect(paperstackCallProblem(args)).toBeUndefined();
  });

  it.each([
    [[], 'paperstack needs a command.'],
    [['backups'], 'backups is not a paperstack command.'],
    [['plugin'], 'paperstack plugin needs a command, such as list.'],
    [['plugin', 'add', 'ocr'], 'plugin add is not a paperstack command.'],
    [['backup', '--fast'], 'backup has no flag --fast.'],
    [
      ['restore'],
      'restore needs the backup: a name in the backups folder, a path, or - for standard input.',
    ],
    [['plugin', 'install', 'ocr'], 'Say who you are with --as <email>.'],
    [
      ['export', '--as', 'sara@example.com'],
      'Say what to export with --organization or --folder <path or id>, one of them.',
    ],
    [
      ['plugin', 'settings', 'ocr', '--set', 'autoOcr', '--as', 'sara@example.com'],
      '--set autoOcr needs a value: --set autoOcr=<value>.',
    ],
  ])('names what paperstack itself refuses: %j', async (args, problem) => {
    expect(paperstackCallProblem(args)).toBe(problem);
    expect(await refusalOf(args)).toBe(problem);
  });

  it('checks only the command and its flags of a call that just names a command', () => {
    expect(paperstackCallProblem(['restore', '--check'], false)).toBeUndefined();
    expect(paperstackCallProblem(['export'], false)).toBeUndefined();
    expect(paperstackCallProblem(['restore', '--fast'], false)).toBe('restore has no flag --fast.');
    expect(paperstackCallProblem(['restores'], false)).toBe(
      'restores is not a paperstack command.',
    );
  });

  it('knows every command paperstack runs, each with its own help', async () => {
    for (const { name } of commandCalls) {
      const { code, out } = await runCommand([...name.split(' '), '--help'], env);

      expect(code).toBe(0);
      expect(out[0]).toMatch(new RegExp(`paperstack ${name}\\b`));
    }
  });
});

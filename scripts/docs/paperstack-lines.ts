// Every `paperstack …` line in the guides is a call the command takes: a made-up command or flag, or
// a call it would refuse, fails here instead of reaching the reader. The server's command
// (`docker compose exec api paperstack …` or `run --rm`, or a bare `paperstack …` outside the Developer guide)
// goes through its own "is this call right?" check; the plugin project's `paperstack build` and
// `paperstack dev` in the Developer guide go through a small check of their own.
//
// A line in a fenced block, or an inline span starting `docker compose`, is a whole call. An
// inline span starting `paperstack` names a command in prose (`paperstack restore --check`), so only
// its command and flags are checked. `<placeholders>` stand for a word, `[optional parts]` are left
// out, and a line whose command is a placeholder (`paperstack <command> --help`) is skipped.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { paperstackCallProblem } from '../../apps/api/src/cli/calls.ts';
import { devFlags } from '../../packages/plugin-dev/src/dev-flags.ts';
import { developerGuide } from './guides.ts';
import { codeLinesOf, codeSpansOf, problemAt } from './markdown.ts';

/** The kinds of fenced block holding lines typed in a terminal. */
const shellKinds = new Set(['', 'sh', 'bash', 'shell', 'console']);

/** The words of one shell command line, quotes taken off, cut into its commands (`|`, `&&`, `;`). */
function shellCommands(line: string): string[][] {
  const commands: string[][] = [[]];
  let word: string | undefined;
  let quote: string | undefined;
  const end = () => {
    if (word !== undefined) commands.at(-1)?.push(word);
    word = undefined;
  };
  for (let at = 0; at < line.length; at += 1) {
    const char = line[at] ?? '';
    if (quote !== undefined) {
      if (char === quote) quote = undefined;
      else word = (word ?? '') + char;
    } else if (char === '"' || char === "'") {
      quote = char;
      word ??= '';
    } else if (char === '<' && word === undefined && /^<[\w -]+>/u.test(line.slice(at))) {
      // A `<placeholder>`, spaces and all, is one word, not a redirection.
      const close = line.indexOf('>', at);
      word = line.slice(at, close + 1);
      at = close;
    } else if (/\s/u.test(char)) end();
    else if (char === '#' && word === undefined) break;
    else if (char === '|' || char === ';' || (char === '&' && line[at + 1] === '&')) {
      end();
      commands.push([]);
      if (line[at + 1] === char) at += 1;
    } else word = (word ?? '') + char;
  }
  end();
  return commands;
}

/** `words` with their redirections (`< file`, `>> log`, `2>&1`) taken out. */
function withoutRedirections(words: readonly string[]): string[] {
  const kept: string[] = [];
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at] ?? '';
    const placeholder = /^<[\w -]+>$/u.test(word);
    const redirection = placeholder ? null : /^\d*(<|>>?|&>)(&\d+)?(.*)$/u.exec(word);
    if (!redirection) kept.push(word);
    // A bare `>` or `<` takes the next word as its file.
    else if (redirection[2] === undefined && redirection[3] === '') at += 1;
  }
  return kept;
}

/** Which `paperstack` a command line runs, with its arguments, if it runs one. */
interface PaperstackCall {
  readonly in: 'server' | 'plugin project';
  readonly args: string[];
}

/** The `paperstack` call of one command's words, if they run one, on `page`. */
function paperstackCallOf(page: string, words: readonly string[]): PaperstackCall | undefined {
  const [first, second, third] = words;
  if (first === 'paperstack') {
    // The Developer guide's bare `paperstack` lines are the plugin project's command.
    const where = page.startsWith(`${developerGuide}/`) ? 'plugin project' : 'server';
    return { in: where, args: words.slice(1) };
  }
  if (first !== 'docker' || second !== 'compose' || (third !== 'exec' && third !== 'run')) {
    return undefined;
  }
  let at = 3;
  // `exec`'s or `run`'s own flags (`-T`, `--rm`), then the service.
  while ((words[at] ?? '').startsWith('-')) at += 1;
  if (words[at + 1] !== 'paperstack') return undefined;
  return { in: 'server', args: words.slice(at + 2) };
}

/** Whether each flag of the plugin project's `paperstack dev` takes a value (a port number). */
const devFlagValues = new Map<string, boolean>(
  Object.entries(devFlags).map(([flag, { type }]) => [flag, type === 'string']),
);

/** The flags of `paperstack dev`, for a reader: `--port, --mail-port, --fresh and --verbose`. */
const devFlagList = [...devFlagValues.keys()]
  .map((flag) => `--${flag}`)
  .join(', ')
  .replace(/, ([^,]+)$/u, ' and $1');

/**
 * Why the plugin project's `paperstack` (packages/plugin-dev) would refuse `args`, or nothing:
 * it has `build`, with nothing after it, and `dev` with the flags in packages/plugin-dev/src/dev-flags.ts.
 */
export function pluginProjectCallProblem(args: readonly string[]): string | undefined {
  const [command, ...rest] = args;
  if (command === 'build') {
    return rest.length === 0 ? undefined : 'paperstack build takes nothing after it.';
  }
  if (command !== 'dev') {
    return `${command ?? 'nothing'} is not a plugin project command: it has build and dev.`;
  }
  for (let at = 0; at < rest.length; at += 1) {
    const [flag = '', value] = (rest[at] ?? '').replace(/^--/u, '').split('=');
    const takesValue = devFlagValues.get(flag);
    if (!(rest[at] ?? '').startsWith('--') || takesValue === undefined) {
      return `paperstack dev has no ${rest[at] ?? ''}: it takes ${devFlagList}.`;
    }
    if (!takesValue || value !== undefined) continue;
    at += 1;
    const next = rest[at];
    if (next === undefined || !/^(\d+|<[^>]+>)$/u.test(next)) {
      return `paperstack dev --${flag} needs a port number.`;
    }
  }
  return undefined;
}

/** `args` with `[optional parts]` and `…` left out, or nothing when the command is a placeholder. */
function shownArgs(call: PaperstackCall): string[] | undefined {
  const args = call.args.filter((arg) => !/^\[.*\]$/u.test(arg) && arg !== '…' && arg !== '...');
  const commandWords =
    call.in === 'server' && args[0] === 'plugin' ? args.slice(0, 2) : args.slice(0, 1);
  return commandWords.some((word) => word.startsWith('<')) ? undefined : args;
}

/** What is wrong with one piece of code's `paperstack` calls, if any. */
function codeProblems(page: string, text: string, whole: boolean): string[] {
  return shellCommands(text).flatMap((words) => {
    const call = paperstackCallOf(page, withoutRedirections(words));
    if (call === undefined) return [];
    const args = shownArgs(call);
    // Prose naming the command itself (`paperstack`) names no call.
    if (args === undefined || (!whole && args.length === 0)) return [];
    const problem =
      call.in === 'server' ? paperstackCallProblem(args, whole) : pluginProjectCallProblem(args);
    return problem === undefined ? [] : [`${['paperstack', ...args].join(' ')}: ${problem}`];
  });
}

/**
 * What is wrong with the `paperstack` lines of `page` (a guide page's repo path), each as
 * `<page>:<line>: <the call>: <problem>`, in page order.
 */
export function paperstackLineProblems(root: string, page: string): string[] {
  const text = readFileSync(join(root, page), 'utf8');
  const blocks = codeLinesOf(text)
    .filter(({ kind }) => shellKinds.has(kind))
    .map(({ text: code, line }) => ({ line, problems: codeProblems(page, code, true) }));
  const spans = codeSpansOf(text).map(({ text: code, line }) => ({
    line,
    problems: codeProblems(page, code, code.startsWith('docker ')),
  }));
  return [...blocks, ...spans]
    .sort((one, other) => one.line - other.line)
    .flatMap(({ line, problems }) => problems.map((problem) => problemAt(page, line, problem)));
}

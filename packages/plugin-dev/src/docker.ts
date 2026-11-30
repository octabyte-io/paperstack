import { spawn } from 'node:child_process';
import type { Readable } from 'node:stream';

/** What one docker command gave back. */
export interface DockerResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * How a docker command that runs on (such as `logs --follow`) is followed: each line it prints on
 * standard output goes to `line` as it comes instead of into its result (standard error, where
 * Docker says why it ended, is still kept), and the command is stopped when `stop` fires.
 */
export interface Follow {
  line: (text: string) => void;
  stop: AbortSignal;
}

/**
 * Runs `docker <args>`, giving it `input` on standard input when given, and gives back its output
 * once it ends, or line by line as `follow` asks: the one place the package runs Docker, so tests
 * hand in a recording stand-in instead.
 */
export type Docker = (args: string[], input?: string, follow?: Follow) => Promise<DockerResult>;

/** Hands each whole line `stream` prints to `line`, and the last unfinished one when it ends. */
function eachLine(stream: Readable, line: (text: string) => void) {
  let rest = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk: string) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop() ?? '';
    for (const text of lines) line(text.replace(/\r$/, ''));
  });
  stream.on('end', () => {
    if (rest !== '') line(rest);
  });
}

/** The real {@link Docker}: the `docker` program on the PATH. */
export const runDocker: Docker = (args, input, follow) =>
  new Promise((resolve) => {
    if (follow?.stop.aborted === true) {
      resolve({ exitCode: 0, stdout: '', stderr: '' });
      return;
    }
    const child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdin.end(input ?? '');
    let stdout = '';
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
    if (follow === undefined) {
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
    } else {
      eachLine(child.stdout, follow.line);
      const stop = () => child.kill();
      follow.stop.addEventListener('abort', stop, { once: true });
      child.on('close', () => {
        follow.stop.removeEventListener('abort', stop);
      });
    }
    child.on('error', (error) => {
      resolve({
        exitCode: 127,
        stdout,
        stderr: `Can't run docker (${error.message}): is Docker installed?`,
      });
    });
    child.on('close', (code) => {
      resolve({ exitCode: follow?.stop.aborted === true ? 0 : (code ?? 1), stdout, stderr });
    });
  });

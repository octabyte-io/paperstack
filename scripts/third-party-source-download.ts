// Downloads for `pnpm third-party-source`, through curl (as Alpine's and sharp-libvips' own build
// scripts fetch them): each file from the first of its addresses that has it, retried a few times, and
// checked against the checksum its recipe gives when it gives one.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';

import { Refused } from './third-party-source-refused.ts';

/** Saves `url` into `file`; true when saved, false when the address has no such file (404 or 410). */
function curl(url: string, file: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'curl',
      [
        '--silent',
        '--show-error',
        '--location',
        // Six tries over about a minute (or as long as a 429's Retry-After asks): Alpine's git server
        // limits how fast one address may download.
        '--retry',
        '6',
        '--output',
        file,
        '--write-out',
        '%{http_code}',
        url,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let status = '';
    let errors = '';
    child.stdout.on('data', (chunk: Buffer) => (status += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (errors += chunk.toString()));
    child.on('error', (error) => {
      reject(new Refused(`could not run curl (${error.message})`));
    });
    child.on('close', (code) => {
      if (code === 0 && /^2\d\d$/.test(status)) {
        resolve(true);
        return;
      }
      rmSync(file, { force: true });
      if (code === 0 && (status === '404' || status === '410')) resolve(false);
      else reject(new Refused(`GET ${url} failed: ${errors.trim() || `status ${status}`}`));
    });
  });
}

async function sha512Of(file: string): Promise<string> {
  const hash = createHash('sha512');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

/**
 * Saves into `file` the first of `urls` that has the file, and checks it against `sha512` (hex) when
 * given. Fails naming the file, and what each address answered, when none has it.
 */
export async function download(
  urls: readonly string[],
  file: string,
  sha512?: string,
): Promise<void> {
  mkdirSync(dirname(file), { recursive: true });
  const failures: string[] = [];
  for (const url of urls) {
    try {
      if (!(await curl(url, file))) failures.push(`${url}: not there`);
      else if (sha512 === undefined || (await sha512Of(file)) === sha512) return;
      else failures.push(`${url}: does not match its checksum`);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      failures.push(error.message);
    }
  }
  throw new Refused(`could not download ${basename(file)}:\n  ${failures.join('\n  ')}`);
}

/** The text at `url` (saved at `file`), or undefined when there is no such file. */
export async function downloadText(url: string, file: string): Promise<string | undefined> {
  mkdirSync(dirname(file), { recursive: true });
  return (await curl(url, file)) ? readFileSync(file, 'utf8') : undefined;
}

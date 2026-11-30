import { access, chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MissingProgram, programPath, runProgram } from './programs.js';

let folder: string;
let path: string | undefined;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'ocr-programs-'));
  path = process.env.PATH;
});
afterEach(async () => {
  process.env.PATH = path;
  await rm(folder, { recursive: true, force: true });
});

describe("OCR's programs", () => {
  it('are found only in fixed folders, never through PATH', async () => {
    // A `tesseract` of someone else's, first on the PATH.
    await writeFile(join(folder, 'tesseract'), '#!/bin/sh\necho stand-in\n');
    await chmod(join(folder, 'tesseract'), 0o755);
    process.env.PATH = `${folder}:${path ?? ''}`;

    const found = await programPath('tesseract');

    expect(found).toMatch(/^\/(usr\/bin|usr\/local\/bin|opt\/homebrew\/bin)\/tesseract$/);
  });

  it('fail as missing, naming what to install, when no fixed folder holds them', async () => {
    const missing = programPath('vipsthumbnail', [folder]);

    await expect(missing).rejects.toBeInstanceOf(MissingProgram);
    await expect(missing).rejects.toThrow(
      /apk add tesseract-ocr tesseract-ocr-data-eng vips-tools/,
    );
  });

  it('run with no shell, so a word that looks like shell is passed as it is', async () => {
    const marker = join(folder, 'ran');
    const exit = await runProgram(
      '/bin/echo',
      [`$(touch ${marker})`, ';', 'touch', marker],
      new Uint8Array(),
      AbortSignal.timeout(5_000),
    );

    expect(exit.stdout.toString()).toBe(`$(touch ${marker}) ; touch ${marker}\n`);
    await expect(access(marker)).rejects.toThrow();
  });

  it('get only OMP_THREAD_LIMIT=1 in their environment', async () => {
    process.env.SECRET_OF_THE_WORKER = 'kept';
    try {
      const exit = await runProgram(
        '/usr/bin/env',
        [],
        new Uint8Array(),
        AbortSignal.timeout(5_000),
      );

      expect(exit.stdout.toString()).toBe('OMP_THREAD_LIMIT=1\n');
    } finally {
      delete process.env.SECRET_OF_THE_WORKER;
    }
  });

  it('are killed when the signal fires', async () => {
    const stop = new AbortController();
    const running = runProgram('/bin/sleep', ['30'], new Uint8Array(), stop.signal);
    stop.abort(new Error('Time is up'));

    await expect(running).rejects.toThrow('Time is up');
  });
});

import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { mailpitImage } from './mailpit.js';

describe('the test Mailpit', () => {
  it('runs the same pinned Mailpit image as the dev and smoke Mailpit', async () => {
    const devCompose = await readFile(
      new URL('../../../../compose.dev.yaml', import.meta.url),
      'utf8',
    );

    expect(devCompose).toMatch(
      new RegExp(`^\\s+image: ${mailpitImage.replaceAll('.', '\\.')}$`, 'm'),
    );
  });
});

import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { garageImage } from './garage.js';

describe('the test Garage', () => {
  it('runs the same pinned Garage image as the dev and smoke Garage', async () => {
    const devCompose = await readFile(
      new URL('../../../../compose.dev.yaml', import.meta.url),
      'utf8',
    );

    expect(devCompose).toMatch(
      new RegExp(`^\\s+image: ${garageImage.replaceAll('.', '\\.')}$`, 'm'),
    );
  });
});

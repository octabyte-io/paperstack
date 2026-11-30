import { describe, expect, it } from 'vitest';

import { imageTags, npmDistTag } from './image-tags.ts';

const image = 'ghcr.io/octabyte-io/paperstack-api';

describe('imageTags', () => {
  it('moves x.y and latest for the highest version overall', () => {
    expect(imageTags(image, '1.2.3', ['v1.2.2', 'v1.2.3', 'v1.1.9'])).toEqual([
      `${image}:1.2.3`,
      `${image}:1.2`,
      `${image}:latest`,
    ]);
  });

  it('moves x.y but not latest for a late patch on an old line', () => {
    expect(imageTags(image, '1.1.10', ['v1.1.9', 'v1.1.10', 'v1.2.3'])).toEqual([
      `${image}:1.1.10`,
      `${image}:1.1`,
    ]);
  });

  it('moves neither x.y nor latest for an older patch in a line that has a newer one', () => {
    expect(imageTags(image, '1.1.8', ['v1.1.8', 'v1.1.9', 'v1.2.3'])).toEqual([`${image}:1.1.8`]);
  });

  it('compares numbers, not text (1.10.0 is above 1.9.0)', () => {
    expect(imageTags(image, '1.10.0', ['v1.9.0', 'v1.10.0'])).toEqual([
      `${image}:1.10.0`,
      `${image}:1.10`,
      `${image}:latest`,
    ]);
  });

  it('treats a version that has no tag yet as released and ignores tags that are not versions', () => {
    expect(imageTags(image, 'v0.1.0', ['', 'v0.1.0-rc.1', 'vnext', 'v0.0.9'])).toEqual([
      `${image}:0.1.0`,
      `${image}:0.1`,
      `${image}:latest`,
    ]);
  });

  it('moves only the exact tag for a prerelease, even above every release', () => {
    expect(imageTags(image, 'v1.0.0-rc.2', ['v0.9.0', 'v1.0.0-rc.1', 'v1.0.0-rc.2'])).toEqual([
      `${image}:1.0.0-rc.2`,
    ]);
  });

  it('ignores prerelease tags when it moves x.y and latest for a release', () => {
    expect(imageTags(image, '0.9.1', ['v0.9.0', 'v0.9.1', 'v1.0.0-rc.1'])).toEqual([
      `${image}:0.9.1`,
      `${image}:0.9`,
      `${image}:latest`,
    ]);
  });

  it('refuses a version that is not x.y.z or x.y.z-rc.N', () => {
    expect(() => imageTags(image, '1.2', [])).toThrow(
      '"1.2" is not a release version like 1.2.3 or 1.2.3-rc.1',
    );
    expect(() => imageTags(image, '1.2.3-beta.1', [])).toThrow('"1.2.3-beta.1" is not');
  });
});

// The api client's npm dist-tag follows the same rule; npm refuses a tag that reads as a version, such as `1.1`.
describe('npmDistTag', () => {
  it('is latest for the highest version overall', () => {
    expect(npmDistTag('1.2.3', ['v1.2.2', 'v1.2.3', 'v1.1.9'])).toBe('latest');
  });

  it('is release-X.Y for a late patch on an old line', () => {
    expect(npmDistTag('1.1.10', ['v1.1.9', 'v1.1.10', 'v1.2.3'])).toBe('release-1.1');
  });

  it('is release-X.Y.Z for an older patch in a line that has a newer one, so release-X.Y never moves back', () => {
    expect(npmDistTag('1.1.8', ['v1.1.8', 'v1.1.9', 'v1.2.3'])).toBe('release-1.1.8');
  });

  it('compares numbers, not text (0.10.0 is above 0.9.0)', () => {
    expect(npmDistTag('0.9.1', ['v0.9.0', 'v0.10.0'])).toBe('release-0.9');
  });

  it('is next for a prerelease, never latest', () => {
    expect(npmDistTag('1.0.0-rc.1', ['v0.9.0', 'v1.0.0-rc.1'])).toBe('next');
  });

  it('refuses a version that is not x.y.z or x.y.z-rc.N', () => {
    expect(() => npmDistTag('0.8', [])).toThrow('"0.8" is not a release version like 1.2.3');
  });
});

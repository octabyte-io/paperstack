import { describe, expect, it } from 'vitest';
import packageJson from '../package.json' with { type: 'json' };
import { guideAddress, guideLink, userGuideStart } from './guide-link';

describe('guide links', () => {
  it("point at the guide folder on GitHub at the version's release tag", () => {
    expect(guideAddress('1.0.0', 'user/search.md')).toBe(
      'https://github.com/octabyte-io/paperstack/blob/v1.0.0/docs/guide/user/search.md',
    );
    expect(guideAddress('1.0.0-rc.1', 'server/plugins.md')).toBe(
      'https://github.com/octabyte-io/paperstack/blob/v1.0.0-rc.1/docs/guide/server/plugins.md',
    );
  });

  it('jump to a heading by its GitHub heading slug', () => {
    expect(guideAddress('1.2.3', 'user/search.md', 'search-keys')).toBe(
      'https://github.com/octabyte-io/paperstack/blob/v1.2.3/docs/guide/user/search.md#search-keys',
    );
  });

  it('use the running PaperStack version', () => {
    expect(guideLink('user/ocr.md', 'run-ocr-again')).toBe(
      `https://github.com/octabyte-io/paperstack/blob/v${packageJson.version}/docs/guide/user/ocr.md#run-ocr-again`,
    );
  });

  it('open the User guide at its start page', () => {
    expect(userGuideStart).toBe(
      `https://github.com/octabyte-io/paperstack/blob/v${packageJson.version}/docs/guide/user/README.md`,
    );
  });
});

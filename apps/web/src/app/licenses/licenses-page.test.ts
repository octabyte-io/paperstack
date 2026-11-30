import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import packageJson from '../../../package.json' with { type: 'json' };
import { FakeApi } from '../../testing/fake-api';
import { expectPublicFooter, textOf } from '../../testing/public-footer';
import { type RunningWeb, startWeb } from '../../testing/start-web';

const rootLicense = path.join(import.meta.dirname, '../../../../../LICENSE');

describe('the public license pages, signed out', () => {
  let api: FakeApi;
  let web: RunningWeb;

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.answerMe(undefined);
    api.beHealthy('9.8.7-fake');
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it('serves the root license text at /license.txt', async () => {
    const response = await fetch(`${web.url}/license.txt`, { redirect: 'manual' });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/^text\/plain/);
    expect(await response.text()).toBe(await readFile(rootLicense, 'utf8'));
  });

  // The image build writes the notices; a checkout has none, so here the address says there are none.
  it('answers /third-party-notices.txt as plain text, saying a checkout has no notices', async () => {
    const response = await fetch(`${web.url}/third-party-notices.txt`, { redirect: 'manual' });

    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toMatch(/^text\/plain/);
    expect(await response.text()).toBe(
      'This install has no third-party notices: only an image build writes them.\n',
    );
  });

  describe('the Licenses page', () => {
    let html: string;

    beforeAll(async () => {
      const response = await fetch(`${web.url}/licenses`, { redirect: 'manual' });
      expect(response.status).toBe(200);
      html = await response.text();
    });

    it('names the core license, its two-year conversion and its copyright line', () => {
      const text = textOf(html);

      expect(text).toContain('FSL-1.1-ALv2');
      expect(text).toContain(
        'Source-available under FSL-1.1-ALv2 · each release becomes Apache-2.0 two years later',
      );
      expect(text).toContain('Copyright 2026 OctaByte');
    });

    it('shows the full license text, and links to it as a file', async () => {
      const license = await readFile(rootLicense, 'utf8');

      expect(textOf(html)).toContain(license.replace(/\s+/g, ' ').trim());
      expect(html).toMatch(/href="\/license\.txt"/);
    });

    it("links to both images' third-party notices", () => {
      expect(html).toMatch(/href="\/third-party-notices\.txt"/);
      expect(html).toMatch(/href="\/api\/third-party-notices\.txt"/);
    });

    it("links to this version's third-party source archive on its release", () => {
      const { version } = packageJson;

      expect(html).toContain(
        `href="https://github.com/octabyte-io/paperstack/releases/download/v${version}/paperstack-${version}-third-party-source.tar.gz"`,
      );
    });

    it('has the public footer', () => {
      expectPublicFooter(html);
    });
  });

  it('has the public footer on the sign-in page', async () => {
    expectPublicFooter(await (await fetch(`${web.url}/sign-in`)).text());
  });

  it('has the public footer on the status page', async () => {
    expectPublicFooter(await (await fetch(`${web.url}/status`)).text());
  });
});

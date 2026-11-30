import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeApi } from '../../testing/fake-api';
import { expectPublicFooter } from '../../testing/public-footer';
import { type RunningWeb, startWeb } from '../../testing/start-web';

/** The opening tag of the element whose `name` (or `id`) is `name`. */
function tagNamed(html: string, name: string): string {
  return new RegExp(`<[a-z]+[^>]*\\b(?:name|id)="${name}"[^>]*>`).exec(html)?.[0] ?? '';
}

describe('the setup page on a fresh install', () => {
  let api: FakeApi;
  let web: RunningWeb;
  let html: string;

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(false);
    web = await startWeb({ API_INTERNAL_URL: api.url });
    html = await (await fetch(`${web.url}/setup`)).text();
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it('guides through finding the setup code in the api log, without knowing the code', () => {
    expect(html).toContain('Welcome to your new PaperStack');
    expect(html).toContain('docker compose logs api | grep &quot;Setup code&quot;');
    expect(html).toMatch(/&quot;message&quot;:&quot;Setup code: (<!-- -->)?(<[^>]+>)?XXXX-XXXX/);
  });

  it('numbers the three points of the guide 1, 2 and 3', () => {
    expect(html).toMatch(
      />1<[\s\S]*?Find the setup code[\s\S]*?>2<[\s\S]*?Name your organization[\s\S]*?>3<[\s\S]*?Create the owner account/,
    );
  });

  it('promises nothing setup cannot keep about the organization name', () => {
    expect(html).not.toMatch(/company/i);
    expect(html).not.toContain('change it later');
  });

  it('has a form the browser does not check, so the api messages are what people see', () => {
    expect(html).toMatch(/<form[^>]*novalidate/i);
    for (const legend of ['Security', 'Organization', 'Owner account']) {
      expect(html).toMatch(new RegExp(`<legend[^>]*>${legend}</legend>`));
    }
    expect(html).toContain('Create organization');
  });

  it.each([
    ['setupCode', ['autoComplete="off"', 'required'], 'Changes every time the api restarts.'],
    ['organizationName', ['maxLength="100"', 'required'], undefined],
    ['ownerName', ['maxLength="100"', 'required'], undefined],
    ['email', ['type="email"', 'maxLength="254"', 'required'], 'You will sign in with this.'],
    [
      'password',
      ['type="password"', 'minLength="12"', 'maxLength="128"', 'autoComplete="new-password"'],
      'At least 12 characters. A short sentence works well.',
    ],
  ])('has the %s field with its HTML hints and help text', (name, attributes, hint) => {
    const input = tagNamed(html, name);
    for (const attribute of attributes) {
      expect(input.toLowerCase()).toContain(attribute.toLowerCase());
    }
    if (hint) expect(html).toContain(hint);
  });

  it('shows the show/hide button on the password field', () => {
    expect(html).toContain('aria-label="Show password"');
  });

  it('has the public footer: the version, self-hosted, Licenses and System status', () => {
    expectPublicFooter(html);
  });
});

import { describe, expect, it } from 'vitest';

import { checkManifest } from './index.js';

/** A manifest that passes every rule; each case changes one part of it. */
const hello = {
  $schema: './node_modules/@octabyte-io/paperstack-plugin-sdk/manifest.schema.json',
  name: 'hello',
  version: '1.0.0',
  displayName: 'Hello',
  description: 'Says hello from each step.',
  paperstack: '^0.9.0',
  scopes: ['documents:read'],
  events: [],
};

/** `manifest` as `JSON.parse` would give it: fields set to `undefined` are left out. */
const asRead = (manifest: unknown): unknown => JSON.parse(JSON.stringify(manifest)) as unknown;

describe('checkManifest', () => {
  it('answers the checked manifest, without the ignored $schema', () => {
    const { $schema, ...rest } = hello;

    expect($schema).toBeDefined();
    expect(checkManifest(hello)).toEqual({ ok: true, manifest: rest, warnings: [] });
  });

  it('lists every problem at once, never just the first', () => {
    const answer = checkManifest({
      name: 'Hello_World',
      version: '1.0',
      displayName: 'Hello',
      paperstack: '^0.9.0',
      scope: ['documents:read'],
      scopes: ['documents:raed', 'tags:write'],
      events: ['membership.created'],
    });

    expect(answer).toEqual({
      ok: false,
      warnings: [],
      problems: [
        '"scope" is not a manifest field',
        '"name" must be 2 to 40 lowercase letters, digits and single dashes, starting with a letter and not ending with a dash',
        '"version" must be a semantic version, such as 1.2.0 or 1.2.0-beta.1',
        '"scopes" names "documents:raed", which is not a scope',
        'Hearing "membership.created" needs the team:read scope',
      ],
    });
  });

  it('names each missing field', () => {
    expect(checkManifest({ name: 'hello' })).toEqual({
      ok: false,
      warnings: [],
      problems: [
        '"version" is missing',
        '"displayName" is missing',
        '"paperstack" is missing',
        '"scopes" is missing',
        '"events" is missing',
      ],
    });
  });

  it('refuses something that is not a JSON object', () => {
    expect(checkManifest(['hello'])).toEqual({
      ok: false,
      warnings: [],
      problems: ['The manifest must be a JSON object'],
    });
  });

  it('lets a write scope or trash:delete cover the events documents:read covers', () => {
    expect(
      checkManifest({ ...hello, scopes: ['tags:write'], events: ['document.created'] }).ok,
    ).toBe(true);
    expect(checkManifest({ ...hello, scopes: ['trash:delete'], events: ['folder.moved'] }).ok).toBe(
      true,
    );
  });

  it('refuses an event PaperStack does not send', () => {
    expect(checkManifest({ ...hello, events: ['document.creatd'] })).toEqual({
      ok: false,
      warnings: [],
      problems: ['"events" names "document.creatd", which is not an event a plugin can hear'],
    });
  });

  describe('a deprecated part (none today: these are made by hand)', () => {
    const deprecated = {
      fields: {
        description: { use: 'the README', since: '1.3' },
        'commands[].confirm': { use: 'a job that asks first', since: '1.4' },
      },
      extensionPoints: { 'document.toolbar': { use: 'document.actions', since: '1.5' } },
    };

    it('warns once for a deprecated field the manifest uses, naming its replacement and release', () => {
      expect(checkManifest(hello, undefined, deprecated)).toMatchObject({
        ok: true,
        warnings: [
          'Hello uses "description", deprecated since PaperStack 1.3: use the README instead. It works until PaperStack 2.0.',
        ],
      });
    });

    it('warns once for a deprecated field inside list entries, however many entries use it', () => {
      const command = {
        label: 'Say hello',
        description: 'Says hello to every document.',
        job: 'say-hello',
        confirm: 'Sure?',
      };
      const manifest = {
        ...hello,
        description: undefined,
        jobs: [{ key: 'say-hello', label: 'Say hello' }],
        commands: [
          { key: 'one', ...command },
          { key: 'two', ...command },
        ],
      };

      expect(checkManifest(asRead(manifest), undefined, deprecated)).toMatchObject({
        ok: true,
        warnings: [
          'Hello uses "commands[].confirm", deprecated since PaperStack 1.4: use a job that asks first instead. It works until PaperStack 2.0.',
        ],
      });
    });

    it('warns for a deprecated extension point the plugin adds to', () => {
      const manifest = {
        ...hello,
        description: undefined,
        calls: [{ key: 'hello', label: 'Say hello', kind: 'read' }],
        ui: { toolbar: [{ key: 'hello', label: 'Say hello', icon: 'hand', call: 'hello' }] },
      };

      expect(checkManifest(asRead(manifest), undefined, deprecated)).toMatchObject({
        ok: true,
        warnings: [
          'Hello uses the extension point document.toolbar, deprecated since PaperStack 1.5: use document.actions instead. It works until PaperStack 2.0.',
        ],
      });
    });

    it('gives no warning for deprecated parts the manifest leaves out', () => {
      expect(
        checkManifest(asRead({ ...hello, description: undefined }), undefined, deprecated),
      ).toEqual(expect.objectContaining({ ok: true, warnings: [] }));
    });
  });

  describe('an event entry naming the version the plugin hears (name@N)', () => {
    // A PaperStack after 1.0 sending document.moved in versions 2 and 3 (2, sent at 1.0, replaced
    // by 3), and folder.moved in 1.
    const sent = {
      'document.moved': { versions: [2, 3], bare: 2, replacedBy: { 2: 3 } },
      'folder.moved': { versions: [1], bare: 1 },
    };

    it('takes a version still sent, next to bare names', () => {
      expect(
        checkManifest({ ...hello, events: ['document.moved@2', 'folder.moved'] }, sent),
      ).toMatchObject({ ok: true, manifest: { events: ['document.moved@2', 'folder.moved'] } });
      expect(checkManifest({ ...hello, events: ['document.moved@3'] }, sent).ok).toBe(true);
    });

    it('warns when the plugin listens to a replaced version, naming the newer one', () => {
      expect(checkManifest({ ...hello, events: ['document.moved@2'] }, sent)).toMatchObject({
        ok: true,
        warnings: [
          'Hello listens to document.moved version 2, which is replaced by version 3. Listen to "document.moved@3" to get it.',
        ],
      });
    });

    it('warns the same for a bare name whose 1.0 version is replaced', () => {
      expect(checkManifest({ ...hello, events: ['document.moved'] }, sent)).toMatchObject({
        ok: true,
        warnings: [
          'Hello listens to document.moved version 2, which is replaced by version 3. Listen to "document.moved@3" to get it.',
        ],
      });
    });

    it('gives no warning for the newest version', () => {
      expect(
        checkManifest({ ...hello, events: ['document.moved@3', 'folder.moved'] }, sent),
      ).toMatchObject({ ok: true, warnings: [] });
    });

    it('refuses a version that is not sent, saying which are', () => {
      expect(checkManifest({ ...hello, events: ['document.moved@1'] }, sent)).toEqual({
        ok: false,
        warnings: [],
        problems: [
          '"events" names "document.moved@1", but version 1 of document.moved isn’t sent; it sends 2, 3',
        ],
      });
    });

    it('reads a version against the events this SDK’s PaperStack sends when given none', () => {
      expect(checkManifest({ ...hello, events: ['document.moved@1'] }).ok).toBe(true);
      expect(checkManifest({ ...hello, events: ['document.moved@9'] })).toMatchObject({
        ok: false,
        problems: [expect.stringContaining('version 9 of document.moved isn’t sent') as unknown],
      });
    });

    it('refuses one name listed in two versions: a plugin hears each change once', () => {
      expect(
        checkManifest({ ...hello, events: ['document.moved', 'document.moved@3'] }, sent),
      ).toEqual({
        ok: false,
        warnings: [],
        problems: [
          '"events" names document.moved twice; list it once, in the version the plugin hears',
        ],
      });
    });

    it('refuses an entry that is no event, and checks the scope of the event it names', () => {
      expect(
        checkManifest({ ...hello, events: ['document.moved@two', 'membership.created@2'] }),
      ).toEqual({
        ok: false,
        warnings: [],
        problems: [
          '"events" names "document.moved@two", which is not an event a plugin can hear',
          'Hearing "membership.created@2" needs the team:read scope',
        ],
      });
    });

    it('refuses a version no longer sent, as only the newer one is sent', () => {
      expect(
        checkManifest({ ...hello, scopes: ['team:read'], events: ['membership.created@1'] }),
      ).toEqual({
        ok: false,
        warnings: [],
        problems: [
          '"events" names "membership.created@1", but version 1 of membership.created isn’t sent; it sends 2',
        ],
      });
    });
  });

  it('answers the plugins a manifest requires, each with its range as written', () => {
    const requires = { 'auto-tag': '>=1.0.0', ocr: '^1.2.0', 'face-blur': '>=1.0.0 <2.0.0 || 3.x' };

    expect(checkManifest({ ...hello, requires })).toMatchObject({
      ok: true,
      manifest: { requires },
    });
  });

  it('reads a manifest without requires, or with an empty one, as one that needs nothing', () => {
    const { $schema, ...rest } = hello;

    expect($schema).toBeDefined();
    expect(checkManifest(hello)).toEqual({ ok: true, manifest: rest, warnings: [] });
    expect(checkManifest({ ...hello, requires: {} })).toEqual({
      ok: true,
      warnings: [],
      manifest: { ...rest, requires: {} },
    });
  });

  it('lists each needed plugin that is no plugin name and each range that is no range', () => {
    expect(
      checkManifest({ ...hello, requires: { Auto_Tag: '>=1.0.0', ocr: 'latest', a: '1.x' } }),
    ).toEqual({
      ok: false,
      warnings: [],
      problems: [
        '"requires" names "Auto_Tag", which is not a plugin name',
        '"requires" gives ocr the range "latest", which is not a range of versions, such as >=1.0.0',
        '"requires" names "a", which is not a plugin name',
      ],
    });
  });

  it('refuses requires that is no map of names to ranges', () => {
    const problem = '"requires" must map each needed plugin’s name to a range of its versions';

    expect(checkManifest({ ...hello, requires: ['auto-tag'] })).toEqual({
      ok: false,
      warnings: [],
      problems: [problem],
    });
    expect(checkManifest({ ...hello, requires: { 'auto-tag': 1 } })).toEqual({
      ok: false,
      warnings: [],
      problems: [problem],
    });
  });

  describe('the paperstack range', () => {
    it.each(['^1.0.0', '^1.4.0', '>=1.4.0 <2.0.0', '>=0.12.0 <0.13.0', '1.x', '~1.2.0'])(
      'accepts %s without a warning',
      (paperstack) => {
        expect(checkManifest({ ...hello, paperstack })).toMatchObject({ ok: true, warnings: [] });
      },
    );

    it('accepts a range with no upper end, warning that it also loads on the next major', () => {
      expect(checkManifest({ ...hello, paperstack: '>=1.0.0' })).toMatchObject({
        ok: true,
        warnings: [
          '"paperstack" is >=1.0.0, which has no upper end, so the plugin would also load on PaperStack 2.0, where breaks are allowed: write ^1.0.0 instead',
        ],
      });
    });

    it.each([
      ['>=1.4.2', '2.0', ': write ^1.4.2 instead'],
      ['^1.0.0 || >=3.1.0', '4.0', ': write ^3.1.0 instead'],
      ['>=0.12.0', '1.0', ': write ^0.12.0 instead'],
      ['>=1.1.0-beta.1', '2.0', ': write ^1.1.0 instead'],
      ['*', '1.0', ''],
    ])('warns about %s, naming the next major', (paperstack, major, instead) => {
      expect(checkManifest({ ...hello, paperstack })).toMatchObject({
        warnings: [
          `"paperstack" is ${paperstack}, which has no upper end, so the plugin would also load on PaperStack ${major}, where breaks are allowed${instead}`,
        ],
      });
    });

    it('still warns about the range when other fields are refused', () => {
      expect(checkManifest({ ...hello, paperstack: '>=1.0.0', scopes: 'all' })).toMatchObject({
        ok: false,
        warnings: [expect.stringContaining('no upper end')],
      });
    });
  });

  it('refuses a plugin that requires itself', () => {
    expect(checkManifest({ ...hello, requires: { hello: '*' } })).toEqual({
      ok: false,
      warnings: [],
      problems: ['"requires" names hello itself; a plugin can’t need itself'],
    });
  });
});

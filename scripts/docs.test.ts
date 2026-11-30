// The docs checks: each reads the real Markdown and fails naming the page, the line and what is wrong.
// Each check is proven twice: the real repo passes, and a small bad sample fails with a clear message.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { codeSampleProblems, samplePages } from './docs/code-samples.ts';
import { licensingTableProblems } from './docs/licensing-table.ts';
import { npmRunProblems } from './docs/npm-run.ts';
import { pictureProblems } from './docs/pictures.ts';
import {
  releaseTagLinkFiles,
  releaseTagLinkProblems,
  setGuideLinkVersion,
} from './docs/release-tag-links.ts';
import { sampleRepo } from './docs/sample-repo.ts';
import { guideFolders, tableOfContentsProblems } from './docs/tables-of-contents.ts';
import { licenseTexts } from './license-check.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

describe("each guide's table of contents", () => {
  it('covers the three guides', () => {
    expect(guideFolders(root)).toEqual([
      'docs/guide/developer',
      'docs/guide/server',
      'docs/guide/user',
    ]);
  });

  it('lists every page in its folder, only pages that exist, and ends with the Licensing line', () => {
    expect(guideFolders(root).flatMap((folder) => tableOfContentsProblems(root, folder))).toEqual(
      [],
    );
  });

  it('names a missing page, an unlisted page and a link outside the guide', () => {
    const repo = sampleRepo({
      'docs/guide/sample/README.md': [
        '# Sample guide',
        '',
        '1. [Install](install.md)',
        '2. [Gone](gone.md)',
        '3. [Elsewhere](../other/page.md), see also [the website](https://example.com)',
        '',
        '- [Licensing](../licensing.md)',
        '',
      ].join('\n'),
      'docs/guide/sample/install.md': '# Install\n',
      'docs/guide/sample/forgotten.md': '# Forgotten\n',
    });

    expect(tableOfContentsProblems(repo, 'docs/guide/sample')).toEqual([
      "docs/guide/sample/README.md:4: lists gone.md, which doesn't exist",
      'docs/guide/sample/README.md:5: links outside the guide to ../other/page.md; only the Licensing line may',
      'docs/guide/sample/README.md:5: links outside the guide to https://example.com; only the Licensing line may',
      'docs/guide/sample/forgotten.md:1: not listed in the table of contents (README.md)',
    ]);
  });

  it('wants pages numbered in order, then one unnumbered Licensing line at the end', () => {
    const repo = sampleRepo({
      'docs/guide/sample/README.md': [
        '# Sample guide',
        '',
        '1. [Install](install.md)',
        '3. [Storage](storage.md)',
        '4. [Licensing](../licensing.md)',
        '5. [Email](email.md)',
        '- [Licensing](../licensing.md)',
        '',
      ].join('\n'),
      'docs/guide/sample/install.md': '# Install\n',
      'docs/guide/sample/storage.md': '# Storage\n',
      'docs/guide/sample/email.md': '# Email\n',
    });
    const unended = sampleRepo({
      'docs/guide/sample/README.md': '# Sample guide\n\n1. [Install](install.md)\n',
      'docs/guide/sample/install.md': '# Install\n',
    });

    expect(tableOfContentsProblems(repo, 'docs/guide/sample')).toEqual([
      'docs/guide/sample/README.md:4: numbered 3, but should be 2',
      'docs/guide/sample/README.md:5: the Licensing line must not be numbered',
      'docs/guide/sample/README.md:6: comes after the Licensing line, which must be last',
      'docs/guide/sample/README.md:7: a second Licensing line; there must be one',
    ]);
    expect(tableOfContentsProblems(unended, 'docs/guide/sample')).toEqual([
      'docs/guide/sample/README.md:3: ends without the Licensing line, [Licensing](../licensing.md)',
    ]);
  });
});

describe('the User guide pictures', () => {
  const picture = (page: string, name: string, alt: string) =>
    [
      '<picture>',
      `  <source media="(prefers-color-scheme: dark)" srcset="images/${page}/${name}.dark.png">`,
      `  <img alt="${alt}" src="images/${page}/${name}.light.png">`,
      '</picture>',
    ].join('\n');

  it('each exist, are each used by a page, and have alt text', () => {
    expect(pictureProblems(root, 'docs/guide/user')).toEqual([]);
  });

  it('names a missing picture, an unused one, a picture without alt text and one in another page’s folder', () => {
    const repo = sampleRepo({
      'docs/guide/sample/README.md': '# Sample guide\n',
      'docs/guide/sample/upload.md': [
        '# Upload',
        '',
        picture('upload', 'panel', 'The upload panel'),
        '',
        picture('upload', 'list', ''),
        '',
        '![The trash](images/trash/list.light.png)',
        '',
      ].join('\n'),
      'docs/guide/sample/images/upload/panel.light.png': 'png',
      'docs/guide/sample/images/upload/list.light.png': 'png',
      'docs/guide/sample/images/upload/list.dark.png': 'png',
      'docs/guide/sample/images/upload/old.light.png': 'png',
      'docs/guide/sample/images/trash/list.light.png': 'png',
    });

    expect(pictureProblems(repo, 'docs/guide/sample')).toEqual([
      "docs/guide/sample/upload.md:4: names images/upload/panel.dark.png, which doesn't exist",
      'docs/guide/sample/upload.md:10: a picture without alt text',
      'docs/guide/sample/upload.md:13: names images/trash/list.light.png, a picture of another page; keep it in images/upload/',
      'docs/guide/sample/images/upload/old.light.png: not used by any page',
    ]);
  });
});

describe('the code samples', () => {
  /** A tested example file of the sample repo. */
  const example = 'packages/plugin-sdk/src/testing/guide/sample/src/events.ts';
  const exampleText = [
    "import type { EventHandlers } from '@octabyte-io/paperstack-plugin-sdk';",
    '',
    'export const events: EventHandlers = {',
    "  'document.created': async (event, ctx) => {",
    '    ctx.log.info(`New document ${event.subject.id}`);',
    '  },',
    '};',
    '',
  ].join('\n');

  it('reads the guides and the package READMEs', () => {
    expect(samplePages(root)).toEqual(
      expect.arrayContaining([
        'docs/guide/developer/first-plugin.md',
        'docs/guide/server/install.md',
        'packages/create-paperstack-plugin/template/README.md',
        'packages/plugin-sdk/README.md',
      ]),
    );
    expect(samplePages(root).filter((page) => !/^(docs\/guide|packages)\//.test(page))).toEqual([]);
  });

  it('are each a copy of part of a tested example, or say why not', () => {
    expect(samplePages(root).flatMap((page) => codeSampleProblems(root, page))).toEqual([]);
  });

  it('take a part cut out of a nested spot, at any indent, and check a marked block of any kind', () => {
    const repo = sampleRepo({
      [example]: exampleText,
      'docs/guide/sample/page.md': [
        '# Page',
        '',
        `<!-- copied from ${example} -->`,
        '```ts',
        "'document.created': async (event, ctx) => {",
        '  ctx.log.info(`New document ${event.subject.id}`);',
        '},',
        '```',
        '',
        '<!-- not a copy: shows the shape only -->',
        '```js',
        'export default {};',
        '```',
        '',
        `<!-- copied from ${example} -->`,
        '```json',
        '};',
        '```',
        '',
        '```sh',
        'npm test',
        '```',
        '',
      ].join('\n'),
    });

    expect(codeSampleProblems(repo, 'docs/guide/sample/page.md')).toEqual([]);
  });

  it('names an edited copy, an unmarked block and a marker naming no tested example', () => {
    const repo = sampleRepo({
      [example]: exampleText,
      'scripts/elsewhere.ts': exampleText,
      'docs/guide/sample/page.md': [
        '# Page',
        '',
        `<!-- copied from ${example} -->`,
        '',
        '```ts',
        'export const events: EventHandlers = {',
        "  'document.created': async (event, ctx) => {",
        '    ctx.log.info(`New document: ${event.subject.id}`);',
        '```',
        '',
        '<!-- not a copy: a marker for the paragraph, not the block -->',
        '',
        'A paragraph.',
        '',
        '```tsx',
        'export default {};',
        '```',
        '',
        '<!-- copied from packages/plugin-sdk/src/testing/guide/sample/src/gone.ts -->',
        '',
        '```ts',
        'export {};',
        '```',
        '',
        '<!-- copied from scripts/elsewhere.ts -->',
        '```ts',
        'export {};',
        '```',
        '',
        '<!-- not a copy: -->',
        '```js',
        'export {};',
        '```',
        '',
      ].join('\n'),
    });

    expect(codeSampleProblems(repo, 'docs/guide/sample/page.md')).toEqual([
      `docs/guide/sample/page.md:8: not a copy of ${example} from here on`,
      'docs/guide/sample/page.md:15: a tsx block with no marker above it: <!-- copied from <tested example file> --> or <!-- not a copy: <why> -->',
      'docs/guide/sample/page.md:19: names packages/plugin-sdk/src/testing/guide/sample/src/gone.ts, which doesn’t exist',
      'docs/guide/sample/page.md:25: names scripts/elsewhere.ts, which isn’t a tested example (those live in packages/plugin-sdk/src/testing/guide/ and packages/api-client/examples/)',
      'docs/guide/sample/page.md:30: says it is not a copy but not why',
    ]);
  });
});

describe('the npm run lines of the Developer guide', () => {
  it('each run a script of the plugin template', () => {
    expect(npmRunProblems(root)).toEqual([]);
  });

  it('names a made-up script', () => {
    const repo = sampleRepo({
      'packages/create-paperstack-plugin/template/package.json': JSON.stringify({
        scripts: { build: 'paperstack build', dev: 'paperstack dev', test: 'vitest run' },
      }),
      'docs/guide/developer/page.md': [
        '# Page',
        '',
        'Run `npm run dev`, then `npm run dev -- --fresh` to start over.',
        '',
        '```sh',
        'npm run lint',
        '```',
        '',
      ].join('\n'),
    });

    expect(npmRunProblems(repo)).toEqual([
      'docs/guide/developer/page.md:6: npm run lint: the plugin template has no "lint" script (it has build, dev, test)',
    ]);
  });
});

describe('the npm packages’ and the API docs’ links to the guides at the release tag', () => {
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    version: string;
  };

  it('each name this version’s tag and a guide page the repo has', () => {
    const files = releaseTagLinkFiles(root);

    expect(files).toEqual(
      expect.arrayContaining([
        'packages/api-client/README.md',
        'packages/plugin-sdk/README.md',
        'apps/api/src/openapi/guide/changes.md',
        'apps/api/src/openapi/guide/events.md',
        'apps/api/openapi.json',
        'apps/api/openapi.public.json',
      ]),
    );
    expect(files.flatMap((page) => releaseTagLinkProblems(root, page, version))).toEqual([]);
  });

  it('names a link at another tag and one to a missing page, and the release moves the tag', () => {
    const at = (tag: string, path: string) =>
      `[a](https://github.com/octabyte-io/paperstack/blob/v${tag}/docs/guide/${path})`;
    const readme = [
      '# Package',
      '',
      at('1.0.0', 'developer/events.md'),
      at('0.9.0', 'developer/events.md#order'),
      at('1.0.0', 'developer/gone.md'),
      '[template](https://github.com/octabyte-io/paperstack/blob/v{{version}}/docs/guide/x.md)',
      '',
    ].join('\n');
    const repo = sampleRepo({
      'packages/sample/README.md': readme,
      'docs/guide/developer/events.md': '# Events\n',
    });

    expect(releaseTagLinkProblems(repo, 'packages/sample/README.md', '1.0.0')).toEqual([
      "packages/sample/README.md:4: links to v0.9.0, not this version's tag v1.0.0",
      "packages/sample/README.md:5: links to docs/guide/developer/gone.md, which doesn't exist",
    ]);
    expect(setGuideLinkVersion(readme, '1.1.0')).toBe(
      readme.replaceAll('/v1.0.0/', '/v1.1.0/').replace('/v0.9.0/', '/v1.1.0/'),
    );
    expect(setGuideLinkVersion(readme, '1.1.0-rc.1')).toBe(
      readme.replaceAll('/v1.0.0/', '/v1.1.0-rc.1/').replace('/v0.9.0/', '/v1.1.0-rc.1/'),
    );
    expect(
      releaseTagLinkProblems(
        sampleRepo({ 'README.md': at('1.1.0-rc.1', 'x.md'), 'docs/guide/x.md': '# X\n' }),
        'README.md',
        '1.1.0-rc.1',
      ),
    ).toEqual([]);
  });
});

describe("the Licensing page's parts table", () => {
  it('matches the real license fields and LICENSE files', () => {
    expect(licensingTableProblems(root)).toEqual([]);
  });

  it('names a wrong license, a wrong LICENSE file, a missing part, a part that is gone and one named twice', () => {
    const json = (fields: Record<string, unknown>) => `${JSON.stringify(fields)}\n`;
    const repo = sampleRepo({
      'pnpm-workspace.yaml': 'packages:\n  - packages/*\n  - plugins/*\n',
      'package.json': json({ name: 'paperstack', private: true, license: 'FSL-1.1-ALv2' }),
      LICENSE: licenseTexts['FSL-1.1-ALv2'],
      'packages/limits/package.json': json({
        name: '@paperstack/limits',
        private: true,
        license: 'FSL-1.1-ALv2',
      }),
      'packages/sdk/package.json': json({ name: '@octabyte-io/sdk', license: 'MIT' }),
      'packages/sdk/LICENSE': licenseTexts['Apache-2.0'],
      'packages/sdk/LICENSE-template': licenseTexts['MIT-0'],
      'packages/sdk/template/package.json': json({ name: '{{name}}', license: 'UNLICENSED' }),
      'plugins/hello/package.json': json({ name: '@paperstack/plugin-hello', license: 'MIT-0' }),
      'plugins/hello/LICENSE': licenseTexts['Apache-2.0'],
      'plugins/new/package.json': json({ name: '@paperstack/plugin-new', license: 'MIT-0' }),
      'docs/guide/licensing.md': [
        '# Licensing',
        '',
        '## Which license each part uses',
        '',
        '| Part | LICENSE file | `license` field |',
        '| --- | --- | --- |',
        '| The repository root | FSL-1.1-ALv2, licensor OctaByte | `FSL-1.1-ALv2` |',
        '| Every other package in `packages/*` | none (covered by the root) | `FSL-1.1-ALv2` |',
        '| The SDK (`@octabyte-io/sdk`) | Apache-2.0 | `Apache-2.0` |',
        '| Examples (`plugins/hello`, `plugins/gone`) | MIT-0 | `MIT-0` |',
        '| The template (`packages/sdk/template`) | MIT-0, in `LICENSE-template` | `UNLICENSED` |',
        '| Hello again (`plugins/hello`) | MIT-0 | `MIT-0` |',
        '',
      ].join('\n'),
    });

    expect(licensingTableProblems(repo)).toEqual([
      'docs/guide/licensing.md:5: no row names @paperstack/plugin-new (plugins/new)',
      'docs/guide/licensing.md:9: @octabyte-io/sdk (packages/sdk) has "license": "MIT"; the table says "Apache-2.0"',
      'docs/guide/licensing.md:10: @paperstack/plugin-hello (plugins/hello) has a LICENSE holding Apache-2.0; the table says MIT-0',
      'docs/guide/licensing.md:10: names `plugins/gone`, which is no part of the repo',
      'docs/guide/licensing.md:12: names @paperstack/plugin-hello (plugins/hello) again; line 10 names it already',
    ]);
  });

  it('names a page without the table', () => {
    const repo = sampleRepo({
      'pnpm-workspace.yaml': 'packages:\n  - packages/*\n',
      'package.json': '{ "name": "paperstack" }\n',
      'docs/guide/licensing.md': '# Licensing\n\nSoon.\n',
    });

    expect(licensingTableProblems(repo)).toEqual([
      'docs/guide/licensing.md:1: has no parts table under "## Which license each part uses"',
    ]);
  });
});

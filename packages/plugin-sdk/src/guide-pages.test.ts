// The Developer guide's pages about the SDK state facts the SDK itself holds: the field value rules'
// answers, the extension points and their limits, the section props and Frost components, the
// sandboxed frame's limits, the test environment's simplifications and the install line of plugin
// data in tests. Each test reads the real page and checks it against the SDK's own source, so the
// guide changes when the SDK does. That its code blocks are copies of the guide plugins' tested
// files is the docs' code-sample check's job.
import { readFileSync } from 'node:fs';

import { bridgeLimits } from '@paperstack/limits';
import { keptSimple } from '@paperstack/shared-checks';
import { expect, it } from 'vitest';

import sdkPackage from '../package.json' with { type: 'json' };
import { valueRules } from './index.js';
import { extensionPoints } from './manifest/plugin-ui.js';
import { sectionProps } from './testing/section-props.js';

/** The Developer guide page `name` (such as `testing.md`), as Markdown. */
const page = (name: string) =>
  readFileSync(new URL(`../../../docs/guide/developer/${name}`, import.meta.url), 'utf8');

/** The part of `text` under heading `heading`, up to the next heading of the same level or higher. */
function partOf(text: string, heading: string): string {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.replace(/^#+ /u, '') === heading);
  expect(start, heading).toBeGreaterThan(-1);
  const rest = lines.slice(start);
  const level = /^#+/u.exec(rest[0] ?? '')?.[0].length ?? 1;
  const end = rest.findIndex(
    (line, index) => index > 0 && (/^#+(?= )/u.exec(line)?.[0].length ?? 99) <= level,
  );
  return rest.slice(1, end === -1 ? undefined : end).join('\n') + '\n';
}

const uiExtensions = page('ui-extensions.md');
const testing = page('testing.md');

it('gives a "Checking a field value" example whose answers are the rules’ own', () => {
  const part = partOf(page('calling-the-api.md'), 'Checking a field value');
  const total = valueRules.number.safeParse(' 01234.50 ');
  const due = valueRules.date.safeParse('2026-02-30');

  expect(part).toContain("valueRules.number.safeParse(' 01234.50 ')");
  expect(part).toContain(`total.data is '${String(total.data)}'`);
  expect(part).toContain("valueRules.date.safeParse('2026-02-30')");
  expect(part).toContain(`message is '${String(due.error?.issues[0]?.message)}'`);
});

it('gives the install line of plugin data in tests at the SDK’s own peer ranges', () => {
  const { peerDependencies } = sdkPackage;
  const install = ['@electric-sql/pglite', 'drizzle-orm', 'pg'].map(
    (name) => `"${name}@${peerDependencies[name as keyof typeof peerDependencies]}"`,
  );

  expect(partOf(testing, 'Plugin data in tests')).toContain(
    `npm install --save-dev ${install.join(' ')}`,
  );
});

it('lists what the test environment keeps simple exactly as the shared checks mark it', () => {
  const listed = [
    ...partOf(testing, 'Kept simple on purpose').matchAll(/^- (.*?)(?=^- |^$)/gmsu),
  ].map(([, item = '']) => item.replaceAll(/\s+/gu, ' ').trim());

  expect(listed).toEqual(
    keptSimple.map((reason) => {
      const what = reason.replace(/^the test environment /u, '');
      return `${what.charAt(0).toUpperCase()}${what.slice(1)}.`;
    }),
  );
});

it('names every extension point with its limit', () => {
  for (const [name, { list, most }] of Object.entries(extensionPoints)) {
    // A table row: the point, its `ui` list and how many entries it takes.
    expect(uiExtensions).toMatch(
      new RegExp(`\\| \`${name}\` +\\| \`ui\\.${list}\` +\\| ${String(most)} +\\|`, 'u'),
    );
  }
});

it('names every section prop and every promised Frost component', () => {
  for (const prop of Object.keys(sectionProps()).filter((key) => key !== 'recorded')) {
    expect(uiExtensions).toContain(`\`${prop}`);
  }
  for (const component of [
    'Button',
    'IconButton',
    'TextButton',
    'Pill',
    'Facts',
    'ListRow',
    'LabelledSection',
    'Alert',
    'Status',
    'ProgressBar',
    'InlineConfirm',
    'ConfirmDialog',
    'Avatar',
    'toast()',
    'copyText()',
  ]) {
    expect(uiExtensions).toContain(`\`${component}\``);
  }
});

it('names the sandboxed frame’s limits a section must live within', () => {
  const part = partOf(uiExtensions, 'Native or sandboxed');
  for (const limit of [
    `${String(bridgeLimits.mostRequestBytes / 1024)} KB`,
    `${String(bridgeLimits.mostWaiting)} `,
    '30 seconds',
    '3 per 10 seconds',
    'copyText()',
    '640 px',
    '272 px',
    'no network',
  ]) {
    expect(part).toContain(limit);
  }
});

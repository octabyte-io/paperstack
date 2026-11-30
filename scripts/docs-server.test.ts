// The docs checks of the `paperstack` lines and the Server guide's lists (see docs.test.ts for the
// others): each reads the real Markdown and fails naming the page, the line and what is wrong, and
// is proven twice: the real repo passes, and a small bad sample fails with a clear message.
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { samplePages } from './docs/code-samples.ts';
import { paperstackLineProblems, pluginProjectCallProblem } from './docs/paperstack-lines.ts';
import { sampleRepo } from './docs/sample-repo.ts';
import {
  commandTableProblems,
  settingNameProblems,
  settingsTableProblems,
} from './docs/server-guide.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

/** Every guide page, as a repo path. */
const guidePages = samplePages(root).filter((page) => page.startsWith('docs/guide/'));

describe('the paperstack lines of the guides', () => {
  it('are each a call the command takes', () => {
    expect(guidePages.flatMap((page) => paperstackLineProblems(root, page))).toEqual([]);
  });

  it('names a made-up flag or command, and a call the command refuses', () => {
    const repo = sampleRepo({
      'docs/guide/server/page.md': [
        '# Page',
        '',
        'Run `paperstack restore --check <name>` first, or `paperstack backup --fast`.',
        '',
        '```sh',
        'docker compose exec -T api paperstack backup --output - > backup.tar',
        'docker compose exec api paperstack plugin install ocr \\',
        '  --yes',
        '17 2 * * * cd /srv/paperstack && docker compose exec -T api paperstack bakup >> backups/backup.log 2>&1',
        'docker compose exec api paperstack <command> --help',
        '```',
        '',
        'Or type `docker compose run --rm api paperstack reset-password` with no email.',
        '',
      ].join('\n'),
    });

    expect(paperstackLineProblems(repo, 'docs/guide/server/page.md')).toEqual([
      'docs/guide/server/page.md:3: paperstack backup --fast: backup has no flag --fast.',
      'docs/guide/server/page.md:7: paperstack plugin install ocr --yes: Say who you are with --as <email>.',
      'docs/guide/server/page.md:9: paperstack bakup: bakup is not a paperstack command.',
      'docs/guide/server/page.md:13: paperstack reset-password: reset-password needs the email of the person to reset.',
    ]);
  });

  it("checks the plugin project's paperstack build and dev in the Developer guide", () => {
    const repo = sampleRepo({
      'docs/guide/developer/page.md': [
        '# Page',
        '',
        '`paperstack build` builds it, `paperstack dev --port 4000 --fresh` runs it.',
        '',
        '```sh',
        'paperstack dev --watch',
        'paperstack test',
        'docker compose exec api paperstack plugin list',
        '```',
        '',
      ].join('\n'),
    });

    expect(paperstackLineProblems(repo, 'docs/guide/developer/page.md')).toEqual([
      'docs/guide/developer/page.md:6: paperstack dev --watch: paperstack dev has no --watch: it takes --port, --mail-port, --fresh and --verbose.',
      'docs/guide/developer/page.md:7: paperstack test: test is not a plugin project command: it has build and dev.',
    ]);
    expect(pluginProjectCallProblem(['build', '--watch'])).toBe(
      'paperstack build takes nothing after it.',
    );
    expect(pluginProjectCallProblem(['dev', '--port'])).toBe(
      'paperstack dev --port needs a port number.',
    );
    expect(pluginProjectCallProblem(['dev', '--mail-port=8026', '--verbose'])).toBeUndefined();
  });
});

describe("the Command page's table", () => {
  it('names every paperstack command and nothing else', () => {
    expect(commandTableProblems(root)).toEqual([]);
  });

  it('names a row that is no command and a command with no row', () => {
    const commands = [
      'setup',
      'plugin list',
      'plugin install <name>',
      'plugin settings <name>',
      'plugin enable <name>',
      'plugin disable <name>',
      'backup',
      'restore <name>',
      'export',
      'reset-password <email>',
      'reencrypt-secrets',
      'plugin uninstall <name>',
    ];
    const repo = sampleRepo({
      'docs/guide/server/command.md': [
        '# The paperstack command',
        '',
        '## Every command',
        '',
        '| Command | What it does |',
        '| ------- | ------------ |',
        ...commands.map((command) => `| \`paperstack ${command}\` | Something |`),
        '',
      ].join('\n'),
    });

    expect(commandTableProblems(repo)).toEqual([
      'docs/guide/server/command.md:18: `paperstack plugin uninstall <name>` is not a paperstack command',
      'docs/guide/server/command.md:3: no row for `paperstack plugin remove`',
    ]);
  });
});

describe("the Settings page's table", () => {
  it('holds exactly the settings of .env.example', () => {
    expect(settingsTableProblems(root)).toEqual([]);
  });

  it('names a setting missing from either side, and one listed twice', () => {
    const repo = sampleRepo({
      '.env.example': [
        '# The key.',
        'SECRETS_KEY=',
        '',
        '# WEB_PORT=3000',
        '# LOG_LEVEL=info',
        '',
      ].join('\n'),
      'docs/guide/server/settings.md': [
        '# Settings',
        '',
        '| Setting | Default |',
        '| ------- | ------- |',
        '| `SECRETS_KEY` | none |',
        '| `WEB_PORT` | `3000` |',
        '| `WEB_PORT` | `3000` |',
        '| `UPLOAD_SIZE` | 100 MB |',
        '',
      ].join('\n'),
    });

    expect(settingsTableProblems(repo)).toEqual([
      'docs/guide/server/settings.md:8: UPLOAD_SIZE is not a setting in .env.example',
      'docs/guide/server/settings.md:7: WEB_PORT is listed twice',
      '.env.example:5: LOG_LEVEL has no row in the table of docs/guide/server/settings.md',
    ]);
  });
});

describe('the setting names of the Server guide', () => {
  it('are each a setting of .env.example, or named on purpose', () => {
    expect(settingNameProblems(root)).toEqual([]);
  });

  it('names an unknown setting, also inside a longer span', () => {
    const repo = sampleRepo({
      '.env.example': 'SECRETS_KEY=\n# SMTP_HOST=\n',
      'docs/guide/server/email.md': [
        '# Email',
        '',
        'Set `SMTP_HOST` and `SMTP_SERVER=smtp.example.com`, then `SECRETS_KEY`; `PLUGINS_PATH` is set',
        'in the image, and a `MAIL_FROM`',
        'is not a setting.',
        '',
        '```sh',
        'SMTP_HOSTNAME=x',
        '```',
        '',
      ].join('\n'),
    });

    expect(settingNameProblems(repo)).toEqual([
      'docs/guide/server/email.md:3: SMTP_SERVER is not a setting in .env.example',
      'docs/guide/server/email.md:4: MAIL_FROM is not a setting in .env.example',
    ]);
  });
});

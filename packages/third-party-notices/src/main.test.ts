import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { sourceArchiveAddress } from './source-archive.ts';

const command = fileURLToPath(new URL('main.ts', import.meta.url));
const sourceArchive = sourceArchiveAddress('example/paperstack', '1.2.3');

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'third-party-notices-'));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function write(path: string, text: string): string {
  const file = join(folder, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

function writePackage(
  path: string,
  fields: Record<string, unknown>,
  files: Record<string, string> = {},
) {
  write(join(path, 'package.json'), JSON.stringify(fields));
  for (const [name, text] of Object.entries(files)) write(join(path, name), text);
}

/** Runs the command in the fixture folder, giving back its exit code, its error output and the file it wrote. */
function runCommand(...args: string[]) {
  const out = join(folder, 'THIRD-PARTY-NOTICES.txt');
  const result = spawnSync(
    process.execPath,
    [command, '--out', out, '--version', '1.2.3', ...args],
    { cwd: folder, encoding: 'utf8' },
  );
  return {
    status: result.status,
    stderr: result.stderr,
    notices: existsSync(out) ? readFileSync(out, 'utf8') : undefined,
  };
}

/** Runs the command for the repository example/paperstack. */
const run = (...args: string[]) => runCommand('--repository', 'example/paperstack', ...args);

const mitText =
  'MIT License\n\nCopyright (c) 2019 Ada Lovelace\n\nPermission is hereby granted, free of charge.\n';

describe('the third-party notices command', () => {
  it('writes each npm package with its name, version, license, copyright line and full license text', () => {
    writePackage(
      'app/node_modules/left-pad',
      { name: 'left-pad', version: '1.3.0', license: 'MIT' },
      {
        LICENSE: mitText,
      },
    );

    const { status, notices } = run('--node-modules', 'app/node_modules');

    expect(status).toBe(0);
    expect(notices).toContain('left-pad 1.3.0\nLicense: MIT\nCopyright (c) 2019 Ada Lovelace\n');
    expect(notices).toContain('Permission is hereby granted, free of charge.');
  });

  it("passes an Apache package's NOTICE text on", () => {
    writePackage(
      'app/node_modules/aws-thing',
      { name: 'aws-thing', version: '3.0.0', license: 'Apache-2.0' },
      {
        'LICENSE.txt': 'Apache License\nVersion 2.0, January 2004\n',
        NOTICE: 'AWS Thing\nCopyright Amazon.com, Inc. or its affiliates.\n',
      },
    );

    const { notices } = run('--node-modules', 'app/node_modules');

    expect(notices).toContain('aws-thing 3.0.0\nLicense: Apache-2.0\n');
    expect(notices).toContain('Apache License\nVersion 2.0, January 2004');
    expect(notices).toContain(
      'NOTICE:\n\nAWS Thing\nCopyright Amazon.com, Inc. or its affiliates.',
    );
  });

  it("points each copyleft component, and only those, at this version's source archive", () => {
    writePackage(
      'app/node_modules/libfoo',
      { name: 'libfoo', version: '2.1.0', license: 'LGPL-3.0-or-later' },
      {
        COPYING: 'GNU LESSER GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\n',
      },
    );
    writePackage(
      'app/node_modules/left-pad',
      { name: 'left-pad', version: '1.3.0', license: 'MIT' },
      {
        LICENSE: mitText,
      },
    );

    const { notices } = run('--node-modules', 'app/node_modules');

    expect(notices).toContain(
      `libfoo 2.1.0\nLicense: LGPL-3.0-or-later\nSource code: ${sourceArchive}\n`,
    );
    expect(notices?.split(sourceArchive)).toHaveLength(2);
  });

  it('takes a choice of licenses as copyleft only when every choice is', () => {
    const licenses = {
      'dual-mit': '(MIT OR GPL-3.0-only)',
      'dual-gpl': '(GPL-2.0-only OR LGPL-2.1-only)',
      mixed: 'BSD-3-Clause AND (MIT OR GPL-2.0-only) AND (Apache-2.0 OR MPL-2.0)',
      'part-copyleft':
        'MIT AND (Apache-2.0 OR LGPL-2.1-or-later WITH GCC-exception-3.1 AND GPL-2.0-only)',
      'with-gpl': '(MIT OR Apache-2.0) AND GPL-2.0-only',
    };
    for (const [name, license] of Object.entries(licenses)) {
      writePackage(`app/node_modules/${name}`, { name, version: '1.0.0', license });
    }

    const { status, notices } = run('--node-modules', 'app/node_modules');

    expect(status).toBe(0);
    const pointed = [...(notices ?? '').matchAll(/^(\S+) 1\.0\.0\nLicense: .+\nSource code: /gm)];
    expect(pointed.map(([, name]) => name)).toEqual(['dual-gpl', 'with-gpl']);
  });

  it('adds the GPL-3.0 text, once, that the LGPL-3.0 entries incorporate', () => {
    for (const name of ['libfoo', 'libbar']) {
      writePackage(
        `app/node_modules/${name}`,
        { name, version: '1.0.0', license: 'LGPL-3.0-or-later' },
        { COPYING: 'GNU LESSER GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\n' },
      );
    }

    const { status, notices } = run('--node-modules', 'app/node_modules');

    expect(status).toBe(0);
    expect(notices?.match(/GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007/g)).toHaveLength(1);
    expect(notices).toContain('TERMS AND CONDITIONS');
  });

  it('adds the text of the exception a license expression names after WITH', () => {
    write(
      'apk/licenses.txt',
      'libgcc-15.2.0-r2 license:\nGPL-2.0-or-later AND LGPL-2.1-or-later WITH GCC-exception-3.1\n\n',
    );

    const { status, notices } = run('--os-packages', 'apk/licenses.txt');

    expect(status).toBe(0);
    expect(notices).toContain('GNU GENERAL PUBLIC LICENSE\nVersion 2, June 1991');
    expect(notices).toContain('GNU LESSER GENERAL PUBLIC LICENSE\n\nVersion 2.1, February 1999');
    expect(notices).toContain('GCC RUNTIME LIBRARY EXCEPTION\n\nVersion 3.1, 31 March 2009');
  });

  it('fails, naming the component, when the exception a license names has no known text', () => {
    writePackage(
      'app/node_modules/odd',
      { name: 'odd', version: '1.0.0', license: 'GPL-2.0-only WITH Our-Own-exception' },
      { COPYING: 'GNU GENERAL PUBLIC LICENSE\nVersion 2, June 1991\n' },
    );

    const { status, stderr, notices } = run('--node-modules', 'app/node_modules');

    expect(status).toBe(1);
    expect(stderr).toContain('odd 1.0.0');
    expect(notices).toBeUndefined();
  });

  it('adds no GPL-3.0 text when no entry is LGPL-3.0', () => {
    writePackage(
      'app/node_modules/libold',
      { name: 'libold', version: '1.0.0', license: 'LGPL-2.1-only' },
      { COPYING: 'GNU LESSER GENERAL PUBLIC LICENSE\nVersion 2.1, February 1999\n' },
    );

    const { notices } = run('--node-modules', 'app/node_modules');

    expect(notices).not.toContain('GNU GENERAL PUBLIC LICENSE\nVersion 3');
  });

  it("reads packages from pnpm's store, platform packages included, and leaves PaperStack's own out", () => {
    const store = 'api/node_modules/.pnpm';
    writePackage(
      `${store}/@img+sharp-libvips-linuxmusl-x64@1.2.0/node_modules/@img/sharp-libvips-linuxmusl-x64`,
      {
        name: '@img/sharp-libvips-linuxmusl-x64',
        version: '1.2.0',
        license: 'LGPL-3.0-or-later',
      },
    );
    writePackage(
      `${store}/@paperstack+plugin-ocr@file+plugins+ocr/node_modules/@paperstack/plugin-ocr`,
      {
        name: '@paperstack/plugin-ocr',
        version: '1.2.3',
        license: 'FSL-1.1-ALv2',
      },
      { LICENSE: 'Functional Source License, Version 1.1, ALv2 Future License\n' },
    );
    writePackage(
      'api/node_modules/@octabyte-io/paperstack-plugin-sdk',
      {
        name: '@octabyte-io/paperstack-plugin-sdk',
        version: '1.2.3',
        license: 'Apache-2.0',
      },
      { LICENSE: 'Copyright 2026 OctaByte\n' },
    );

    const { status, notices } = run('--node-modules', 'api/node_modules');

    expect(status).toBe(0);
    // The platform package ships no license file, so the standard LGPL-3.0 text stands in.
    expect(notices).toContain(
      '@img/sharp-libvips-linuxmusl-x64 1.2.0\nLicense: LGPL-3.0-or-later\n',
    );
    expect(notices).toContain('GNU LESSER GENERAL PUBLIC LICENSE');
    expect(notices).not.toContain('paperstack-plugin-sdk');
    expect(notices).not.toContain('plugin-ocr');
    expect(notices).not.toContain('OctaByte');
  });

  it('lists the packages Next.js ships compiled into itself, by the license each copy states or carries', () => {
    const next = 'web/node_modules/next';
    writePackage(
      next,
      { name: 'next', version: '16.4.3', license: 'MIT' },
      { 'license.md': mitText },
    );
    writePackage(
      `${next}/dist/compiled/acorn`,
      { name: 'acorn', license: 'MIT' },
      { LICENSE: 'MIT License\n\nCopyright (C) 2012-2022 by various contributors\n' },
    );
    writePackage(
      `${next}/dist/compiled/@vercel/og`,
      { name: '@vercel/og', version: '0.8.5', license: 'MPL-2.0' },
      {
        // A list item in the license text, not a copyright line.
        LICENSE: 'Mozilla Public License Version 2.0\n(c) under Patent Claims infringed\n',
        NOTICE: 'Vercel OG notice\n',
      },
    );
    // React's copies state no license, but carry its file.
    writePackage(
      `${next}/dist/compiled/react`,
      { name: 'react-builtin' },
      { LICENSE: 'MIT License\n\nCopyright (c) Meta Platforms, Inc. and affiliates.\n' },
    );
    // Next's own compiled code: no package of its own, so its entry covers it.
    write(`${next}/dist/compiled/next-server/app-page.runtime.prod.js`, '');

    const { status, stderr, notices } = run('--node-modules', 'web/node_modules');

    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(notices).toContain(
      'acorn\nCompiled into next 16.4.3\nLicense: MIT\nCopyright (C) 2012-2022 by various contributors\n',
    );
    expect(notices).toContain(
      `@vercel/og 0.8.5\nCompiled into next 16.4.3\nLicense: MPL-2.0\nSource code: ${sourceArchive}\n\nMozilla Public License Version 2.0\n(c) under Patent Claims infringed\n\nNOTICE:\n\nVercel OG notice`,
    );
    expect(notices).toContain(
      'react-builtin\nCompiled into next 16.4.3\nLicense: NOASSERTION\nCopyright (c) Meta Platforms, Inc. and affiliates.\n',
    );
    expect(notices).not.toContain('next-server');
  });

  it('lists the outside packages an esbuild bundle inlined, read from its metafile', () => {
    writePackage(
      'sdk/node_modules/.pnpm/clsx@2.1.1/node_modules/clsx',
      { name: 'clsx', version: '2.1.1', license: 'MIT' },
      {
        'license.md': mitText,
      },
    );
    write(
      'sdk/meta.json',
      JSON.stringify({
        inputs: {
          'ui-kit/index.ts': {},
          '../ui/src/button.tsx': {},
          'node_modules/.pnpm/clsx@2.1.1/node_modules/clsx/dist/clsx.mjs': {},
          'react-for-require:react': {},
        },
      }),
    );

    const { status, notices } = run('--metafile', 'sdk/meta.json=sdk');

    expect(status).toBe(0);
    expect(notices).toContain('clsx 2.1.1\nLicense: MIT\nCopyright (c) 2019 Ada Lovelace');
  });

  it("lists the Alpine packages from apk's license list, with the license files their -doc packages installed", () => {
    write(
      'apk/licenses.txt',
      [
        'busybox-1.37.0-r31 license:',
        'GPL-2.0-only',
        '',
        'tesseract-ocr-data-eng-4.1.0-r2 license:',
        'Apache-2.0',
        '',
        '',
      ].join('\n'),
    );
    write(
      'apk/share/licenses/busybox/LICENSE',
      'GNU GENERAL PUBLIC LICENSE\nCopyright (C) 1989, 1991 Free Software Foundation\n',
    );

    const { status, notices } = run(
      '--os-packages',
      'apk/licenses.txt',
      '--os-license-files',
      'apk/share/licenses',
    );

    expect(status).toBe(0);
    expect(notices).toContain(
      `busybox 1.37.0-r31\nLicense: GPL-2.0-only\nCopyright (C) 1989, 1991 Free Software Foundation\nSource code: ${sourceArchive}\n`,
    );
    // No license file of its own: the standard Apache-2.0 text stands in.
    expect(notices).toContain('tesseract-ocr-data-eng 4.1.0-r2\nLicense: Apache-2.0\n');
    expect(notices).toContain('TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION');
  });

  it("takes every file in an Alpine package's license folder as its license text, whatever its name", () => {
    write('apk/licenses.txt', 'leptonica-1.87.0-r0 license:\ncustom\n\n');
    write(
      'apk/share/licenses/leptonica/leptonica-license.txt',
      'Copyright (C) 2001-2024 Leptonica.\nRedistribution and use in source and binary forms are permitted.\n',
    );

    const { status, notices } = run(
      '--os-packages',
      'apk/licenses.txt',
      '--os-license-files',
      'apk/share/licenses',
    );

    expect(status).toBe(0);
    expect(notices).toContain(
      'leptonica 1.87.0-r0\nLicense: custom\nCopyright (C) 2001-2024 Leptonica.\n\nCopyright (C) 2001-2024 Leptonica.\nRedistribution and use',
    );
  });

  it('needs no text for the public-domain part of an Alpine package with no license files', () => {
    write(
      'apk/licenses.txt',
      'libarchive-3.8.11-r0 license:\nBSD-2-Clause AND BSD-3-Clause AND Public-Domain\n\n',
    );

    const { status, notices } = run('--os-packages', 'apk/licenses.txt');

    expect(status).toBe(0);
    expect(notices).toContain(
      'libarchive 3.8.11-r0\nLicense: BSD-2-Clause AND BSD-3-Clause AND Public-Domain\n',
    );
    // The two standard BSD texts, and nothing for the part no one holds rights to.
    expect(notices?.match(/Redistribution and use in source and binary forms/g)).toHaveLength(2);
  });

  it('lists extra files such as fonts, as their description gives them', () => {
    write(
      'fonts/inter/OFL.txt',
      'Copyright 2020 The Inter Project Authors\n\nSIL OPEN FONT LICENSE Version 1.1\n',
    );
    write(
      'fonts/extras.json',
      JSON.stringify([
        { name: 'Inter', version: '4.1', license: 'OFL-1.1', licenseFile: 'inter/OFL.txt' },
      ]),
    );

    const { status, notices } = run('--extras', 'fonts/extras.json');

    expect(status).toBe(0);
    expect(notices).toContain(
      'Inter 4.1\nLicense: OFL-1.1\nCopyright 2020 The Inter Project Authors\n\nCopyright 2020 The Inter Project Authors\n\nSIL OPEN FONT LICENSE Version 1.1',
    );
  });

  it('writes the same file from the same input, every time', () => {
    for (const [name, version] of [
      ['zeta', '1.0.0'],
      ['alpha', '2.0.0'],
      ['alpha', '1.0.0'],
    ] as const) {
      writePackage(
        `app/node_modules/.pnpm/${name}@${version}/node_modules/${name}`,
        { name, version, license: 'MIT' },
        {
          LICENSE: mitText,
        },
      );
    }

    const first = run('--node-modules', 'app/node_modules').notices;
    const second = run('--node-modules', 'app/node_modules').notices;

    expect(first).toBe(second);
    const headings = first?.match(/^(alpha|zeta) \S+$/gm);
    expect(headings).toEqual(['alpha 1.0.0', 'alpha 2.0.0', 'zeta 1.0.0']);
  });

  it('points to the source archive of the repository the package.json it runs beside names, when not given one', () => {
    write(
      'package.json',
      JSON.stringify({
        repository: { type: 'git', url: 'git+https://github.com/someone/paper.git' },
      }),
    );
    writePackage('app/node_modules/libfoo', {
      name: 'libfoo',
      version: '2.1.0',
      license: 'LGPL-2.1-only',
    });

    const { status, notices } = runCommand('--node-modules', 'app/node_modules');

    expect(status).toBe(0);
    expect(notices).toContain(
      'Source code: https://github.com/someone/paper/releases/download/v1.2.3/paperstack-1.2.3-third-party-source.tar.gz',
    );
  });

  it('fails when it is given no repository and the package.json beside it names none', () => {
    write('package.json', JSON.stringify({ name: 'x' }));

    const { status, stderr, notices } = runCommand();

    expect(status).toBe(1);
    expect(stderr).toContain('--repository');
    expect(notices).toBeUndefined();
  });

  it('fails, naming the component and writing nothing, when a component has no license it can find', () => {
    writePackage(
      'app/node_modules/left-pad',
      { name: 'left-pad', version: '1.3.0', license: 'MIT' },
      {
        LICENSE: mitText,
      },
    );
    writePackage('app/node_modules/mystery', { name: 'mystery', version: '0.0.1' });

    const { status, stderr, notices } = run('--node-modules', 'app/node_modules');

    expect(status).toBe(1);
    expect(stderr).toContain('mystery 0.0.1');
    expect(stderr).not.toContain('left-pad');
    expect(notices).toBeUndefined();
  });
});

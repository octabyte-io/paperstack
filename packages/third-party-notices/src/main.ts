#!/usr/bin/env node
// `third-party-notices`: writes one THIRD-PARTY-NOTICES.txt from what ships (ADR 0155). Image builds
// and the SDK's pack step run it; it writes nothing and exits 1 when a component has no license.
//
//   third-party-notices --out <file> --version <version> [--repository <owner/name>]
//     (the repository whose release holds the source archive; by default the one the package.json
//     in the current folder names)
//     [--node-modules <folder>]...    a node_modules folder that ships, such as `pnpm deploy` output
//     [--metafile <file>[=<folder>]]... an esbuild metafile; its inputs are relative to <folder>
//                                      (default: the current folder, where esbuild runs by default)
//     [--os-packages <file>]           the saved output of `apk info --license <installed packages>`
//     [--os-license-files <folder>]    the license files Alpine's -doc packages installed
//                                      (/usr/share/licenses, copied out of a build stage)
//     [--extras <file>]...             a JSON list of extra components, such as fonts:
//                                      [{ name, version, license, licenseFile, noticeFile? }], the
//                                      files relative to the list
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { MissingLicenses, thirdPartyNotices } from './notices.ts';
import { repositoryOf, sourceArchiveAddress } from './source-archive.ts';

const { values } = parseArgs({
  options: {
    out: { type: 'string' },
    repository: { type: 'string' },
    version: { type: 'string' },
    'node-modules': { type: 'string', multiple: true, default: [] },
    metafile: { type: 'string', multiple: true, default: [] },
    'os-packages': { type: 'string' },
    'os-license-files': { type: 'string' },
    extras: { type: 'string', multiple: true, default: [] },
  },
});

function fail(message: string): never {
  process.stderr.write(`third-party-notices: ${message}\n`);
  process.exit(1);
}

const { out, version } = values;
if (out === undefined || version === undefined) fail('--out and --version are required');
const repository =
  values.repository ??
  (existsSync('package.json')
    ? repositoryOf(JSON.parse(readFileSync('package.json', 'utf8')) as object)
    : undefined);
if (repository === undefined) {
  fail('--repository is required: the package.json in this folder names no GitHub repository');
}

try {
  const notices = thirdPartyNotices({
    nodeModules: values['node-modules'].map((folder) => resolve(folder)),
    metafiles: values.metafile.map((value) => {
      const [file = '', workingDir = '.'] = value.split('=');
      return { file: resolve(file), workingDir: resolve(workingDir) };
    }),
    osPackages:
      values['os-packages'] === undefined
        ? undefined
        : {
            licenseList: resolve(values['os-packages']),
            licenseFiles:
              values['os-license-files'] === undefined
                ? undefined
                : resolve(values['os-license-files']),
          },
    extras: values.extras.map((file) => resolve(file)),
    sourceArchive: sourceArchiveAddress(repository, version),
  });
  writeFileSync(out, notices);
} catch (error) {
  if (error instanceof MissingLicenses) fail(error.message);
  throw error;
}

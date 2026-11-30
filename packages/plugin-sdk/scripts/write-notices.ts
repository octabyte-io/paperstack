// The pack step (`prepack`): writes THIRD-PARTY-NOTICES.txt, the outside code the SDK's bundles
// inline (the `/ui` Frost components, the field value rules, the test utilities), from the metafiles
// their builds saved (ADR 0155). Fails, packing nothing, when the build hasn't run or a component
// has no license. The SDK's dependencies stay outside its bundles and carry their own licenses. The
// notices point to the source archive of the repository the SDK's package.json names.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import sdkPackage from '../package.json' with { type: 'json' };

const sdkFolder = fileURLToPath(new URL('..', import.meta.url));
const generator = fileURLToPath(import.meta.resolve('@paperstack/third-party-notices/main'));

const bundles = ['ui-kit', 'value-rules', 'testing'];
execFileSync(
  process.execPath,
  [
    generator,
    ...['--out', 'THIRD-PARTY-NOTICES.txt', '--version', sdkPackage.version],
    ...bundles.flatMap((name) => ['--metafile', `metafiles/${name}.json=.`]),
  ],
  { cwd: sdkFolder, stdio: 'inherit' },
);

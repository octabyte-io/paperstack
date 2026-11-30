// The npm part of the third-party source archive: for each copyleft npm package release shipped (such
// as a copy Next.js compiles into itself), the tarball that release published on the npm registry,
// checked against the checksum the registry gives for it.
import { join } from 'node:path';

import { download, downloadText } from './third-party-source-download.ts';
import { Refused } from './third-party-source-refused.ts';
import { type NpmSource } from './third-party-source-plan.ts';

const registry = 'https://registry.npmjs.org';

/** Writes each release's tarball into `folder`, giving one README line per release. */
export async function npmSources(sources: readonly NpmSource[], folder: string): Promise<string[]> {
  const lines: string[] = [];
  for (const { name, version } of sources) {
    const release = `${name.replace('/', '__')}-${version}`;
    const text = await downloadText(
      `${registry}/${name}/${version}`,
      join(folder, release, 'release.json'),
    );
    const { dist } = (text === undefined ? {} : JSON.parse(text)) as {
      dist?: { tarball?: string; integrity?: string };
    };
    const sha512 = /^sha512-(.+)$/.exec(dist?.integrity ?? '')?.[1];
    if (dist?.tarball === undefined || sha512 === undefined)
      throw new Refused(
        `the npm registry gives no tarball with a sha512 checksum for ${name} ${version}`,
      );
    const tarball = `${release}.tgz`;
    await download(
      [dist.tarball],
      join(folder, release, tarball),
      Buffer.from(sha512, 'base64').toString('hex'),
    );
    lines.push(
      `${release}/: ${name} ${version}. The tarball that release published on the npm registry (${dist.tarball}), and the registry's description of it (release.json).`,
    );
  }
  return lines;
}

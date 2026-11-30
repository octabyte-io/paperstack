// The Alpine part of the third-party source archive: for each aport, its APKBUILD at the aports
// commit the shipped packages were built from, and every file its `source` names (for both shipped
// CPU types, x86_64 and aarch64): the aport's own files (patches, configuration) from Alpine's aports
// repository, and each upstream file from Alpine's own copy of it (distfiles), else from the address
// the APKBUILD gives. Each file must match the APKBUILD's sha512sums.
import { join } from 'node:path';

import { download, downloadText } from './third-party-source-download.ts';
import { Refused } from './third-party-source-refused.ts';
import { type AlpineSource } from './third-party-source-plan.ts';

const aports = 'https://git.alpinelinux.org/aports/plain';
const repositories = ['main', 'community'];

export interface AlpineOptions {
  /** The images' Alpine release (`/etc/alpine-release`), such as 3.24.4. */
  readonly alpineRelease: string;
  /**
   * The output of the shell `script` run with no network where `folder` is mounted at /aports
   * (APKBUILDs are shell scripts: they are read where they can do no harm).
   */
  readonly evaluate: (folder: string, script: string) => string;
}

/** For each folder of /aports, `>>> <folder>`, its source list, `>>> sums` and its sha512sums, per CPU type. */
const evaluateScript = `
for dir in /aports/*/; do
  for arch in x86_64 aarch64; do
    (
      cd "$dir" || exit 1
      CARCH=$arch; CBUILD=$arch-alpine-linux-musl; CHOST=$CBUILD; CTARGET=$CBUILD; CTARGET_ARCH=$arch
      . ./APKBUILD >/dev/null 2>&1 </dev/null
      printf '>>> %s\\n' "$(basename "$dir")"
      printf '%s\\n' $source
      printf '>>> sums\\n%s\\n' "$sha512sums"
    )
  done
done
`;

interface Recipe {
  readonly sources: Set<string>;
  readonly sums: Map<string, string>;
}

function recipes(output: string): Map<string, Recipe> {
  const byFolder = new Map<string, Recipe>();
  for (const block of output.split(/^>>> (?!sums$)/m).slice(1)) {
    const [head = '', sums = ''] = block.split(/^>>> sums$/m);
    const [folder = '', ...sources] = head.split('\n').filter((line) => line.trim() !== '');
    const recipe = byFolder.get(folder) ?? { sources: new Set(), sums: new Map() };
    for (const source of sources) recipe.sources.add(source.trim());
    for (const line of sums.split('\n')) {
      const [hash, file] = line.trim().split(/\s+/);
      if (hash !== undefined && file !== undefined) recipe.sums.set(file, hash);
    }
    byFolder.set(folder, recipe);
  }
  return byFolder;
}

/** Runs `jobs` a few at a time. */
async function inTurns(jobs: (() => Promise<void>)[], atOnce = 6): Promise<void> {
  const queue = [...jobs];
  await Promise.all(
    Array.from({ length: atOnce }, async () => {
      for (let job = queue.shift(); job !== undefined; job = queue.shift()) await job();
    }),
  );
}

/** Writes each aport's folder into `folder`, giving one README line per aport. */
export async function alpineSources(
  sources: readonly AlpineSource[],
  folder: string,
  { alpineRelease, evaluate }: AlpineOptions,
): Promise<string[]> {
  const branch = `v${alpineRelease.split('.').slice(0, 2).join('.')}`;
  const found = new Map<AlpineSource, { name: string; repository: string }>();
  await inTurns(
    sources.map((source) => async () => {
      const name = `${source.origin}-${source.version}`;
      for (const repository of repositories) {
        const apkbuild = await downloadText(
          `${aports}/${repository}/${source.origin}/APKBUILD?id=${source.commit}`,
          join(folder, name, 'APKBUILD'),
        );
        if (apkbuild === undefined) continue;
        found.set(source, { name, repository });
        return;
      }
      throw new Refused(
        `no APKBUILD for ${source.origin} at aports commit ${source.commit} in ${repositories.join(' or ')}`,
      );
    }),
  );
  const byFolder = recipes(evaluate(folder, evaluateScript));
  const jobs = sources.flatMap((source) => {
    const { name, repository } = found.get(source) ?? { name: '', repository: '' };
    const recipe = byFolder.get(name);
    if (recipe === undefined) throw new Refused(`could not read the APKBUILD of ${name}`);
    return [...recipe.sources].map((entry) => async () => {
      const [file = '', url] = entry.includes('::')
        ? entry.split('::')
        : entry.includes('://')
          ? [entry.slice(entry.lastIndexOf('/') + 1), entry]
          : [entry];
      const urls =
        url === undefined
          ? [`${aports}/${repository}/${source.origin}/${file}?id=${source.commit}`]
          : [`https://distfiles.alpinelinux.org/distfiles/${branch}/${file}`, url];
      const sha512 = recipe.sums.get(file);
      if (sha512 === undefined)
        throw new Refused(`the APKBUILD of ${name} gives no checksum for ${file}`);
      await download(urls, join(folder, name, file), sha512);
    });
  });
  await inTurns(jobs);
  return sources.map((source) => {
    const { name, repository } = found.get(source) ?? { name: '', repository: '' };
    return `alpine/${name}/: ${source.packages.join(', ')}. Alpine's aport ${repository}/${source.origin} at aports commit ${source.commit}.`;
  });
}

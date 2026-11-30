import { readFileSync } from 'node:fs';
import path from 'node:path';
import { repositoryOf, sourceArchiveAddress } from '@paperstack/third-party-notices';

/**
 * The repository the app is built from, read while it is built (the Licenses page is static): the
 * image build's `REPOSITORY` argument, which the release sets to its own repository and the notices
 * also point to, or else the repository the root package.json names (`next build` runs in
 * `apps/web`).
 */
function builtFrom(): string {
  if (process.env.REPOSITORY) return process.env.REPOSITORY;
  const rootPackage = readFileSync(path.join(process.cwd(), '../../package.json'), 'utf8');
  const repository = repositoryOf(JSON.parse(rootPackage) as object);
  if (repository === undefined) throw new Error('The root package.json names no GitHub repository');
  return repository;
}

/**
 * The address of a release's source archive: the exact source of every GPL, LGPL and MPL component
 * in that version, attached to its release.
 */
export const releaseSourceArchive = (version: string): string =>
  sourceArchiveAddress(builtFrom(), version);

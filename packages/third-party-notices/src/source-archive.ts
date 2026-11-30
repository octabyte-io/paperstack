// A release's third-party source archive (ADR 0155): the exact upstream source of every GPL, LGPL and
// MPL component that version ships, attached to its GitHub release. The notices, the Licenses page
// and the smoke test point to it, and the release workflow builds and attaches it, all under these
// names. The package's public entry: it imports nothing, so root scripts and the web app can read it.

/** The archive's file name, the name of the release asset. */
export const sourceArchiveName = (version: string): string =>
  `paperstack-${version}-third-party-source.tar.gz`;

/** The address of the archive of `version`, attached to the release `v<version>` of `repository`. */
export const sourceArchiveAddress = (repository: string, version: string): string =>
  `https://github.com/${repository}/releases/download/v${version}/${sourceArchiveName(version)}`;

/**
 * The GitHub repository (`<owner>/<name>`) a package.json's `repository` field names, as an address
 * (`git+https://github.com/<owner>/<name>.git`, with or without `{ url }` around it) or as
 * `github:<owner>/<name>`; nothing when it names none.
 */
export function repositoryOf(packageJson: { readonly repository?: unknown }): string | undefined {
  const { repository } = packageJson;
  const address =
    typeof repository === 'object' && repository !== null && 'url' in repository
      ? repository.url
      : repository;
  if (typeof address !== 'string') return undefined;
  return /^(?:github:|(?:git\+)?https:\/\/github\.com\/)(?<name>[\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/u.exec(
    address,
  )?.groups?.['name'];
}

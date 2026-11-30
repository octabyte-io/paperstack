// Writes the starter project from the template, a real folder of files shipped in this package
// with blanks such as `{{name}}`. The template names no PaperStack version: the scaffold's own
// version is what the project's SDK and dev package are pinned to, and the ranges come from it
// (and, for the libraries the README names, from the SDK's own peer ranges).
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageFolder = fileURLToPath(new URL('..', import.meta.url));
const templateFolder = join(packageFolder, 'template');

/** Template files npm would leave out of the package under their real name, by their written name. */
const renamed: Record<string, string> = { gitignore: '.gitignore' };

/** The scaffold's own version, which is PaperStack's (ADR 0043). */
export async function scaffoldVersion(): Promise<string> {
  const packageJson = JSON.parse(await readFile(join(packageFolder, 'package.json'), 'utf8')) as {
    version: string;
  };
  return packageJson.version;
}

/** The SDK's peer ranges of the libraries a plugin's data and its tests use, named in the README. */
async function dataLibraryRanges(): Promise<Record<string, string>> {
  // The schema file sits at the SDK's root, beside its package.json, which it doesn't export.
  const schema = fileURLToPath(
    import.meta.resolve('@octabyte-io/paperstack-plugin-sdk/manifest.schema.json'),
  );
  const { peerDependencies: peers } = JSON.parse(
    await readFile(join(dirname(schema), 'package.json'), 'utf8'),
  ) as { peerDependencies: Record<string, string | undefined> };
  const range = (library: string) => {
    const found = peers[library];
    if (found === undefined) throw new Error(`The plugin SDK names no range for ${library}`);
    return found;
  };
  return {
    pgliteRange: range('@electric-sql/pglite'),
    drizzleRange: range('drizzle-orm'),
    pgRange: range('pg'),
  };
}

/** What fills the template's blanks. */
export interface ProjectAnswers {
  readonly name: string;
  readonly displayName: string;
}

/**
 * The blanks for a project made with PaperStack version `version`: the version itself, the
 * manifest's `paperstack` range and the SDK peer range (ADR 0126): both are this minor or any later
 * one in the major (`^1.3.0`). On 0.x, when any minor may break, both keep to this minor: the
 * manifest's as `>=0.10.0 <0.11.0`, the SDK's as `^0.10.0` (0.10.x only).
 */
function blanks(answers: ProjectAnswers, version: string): Record<string, string> {
  const [major = '0', minor = '0'] = version.split('.');
  const sdkRange = `^${major}.${minor}.0`;
  return {
    name: answers.name,
    displayName: answers.displayName,
    version,
    paperstackRange: major === '0' ? `>=0.${minor}.0 <0.${String(Number(minor) + 1)}.0` : sdkRange,
    sdkRange,
  };
}

async function templateFiles(): Promise<string[]> {
  const entries = await readdir(templateFolder, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(templateFolder, join(entry.parentPath, entry.name)));
}

/**
 * Writes the starter project for `answers` into `folder`, made if missing, for PaperStack
 * `version` (the scaffold's own when left out).
 */
export async function writeProject(
  folder: string,
  answers: ProjectAnswers,
  version?: string,
): Promise<void> {
  const filled = {
    ...blanks(answers, version ?? (await scaffoldVersion())),
    ...(await dataLibraryRanges()),
  };
  for (const file of await templateFiles()) {
    const text = await readFile(join(templateFolder, file), 'utf8');
    const target = join(folder, renamed[file] ?? file);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(
      target,
      text.replace(/\{\{(\w+)\}\}/gu, (blank, key: string) => filled[key] ?? blank),
    );
  }
}

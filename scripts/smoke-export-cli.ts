// `paperstack export` in the export pass of `pnpm smoke` (scripts/smoke-export.ts), on the same
// install: `--as sara@… --folder "Invoices 2026"` saves the ZIP into the backups folder, its owner's
// only (600, owned by the api's user) with no `.partial` left beside it, holding the same files as
// Sara's export through the api; `--output -` sends the same files on standard output; Ali, a
// Member, is refused `--organization`; and in the worker's container the command is refused with
// "start the api".
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ali,
  backupsFolder,
  backupsPath,
  compose,
  folderName,
  openBackups,
  paperstackBytes,
  paperstackIn,
  sara,
  unzip,
} from './smoke-export-stack.ts';
import { expectEqual, step } from './smoke-http.ts';

/** A ZIP read back: its top folder's name and every entry. */
interface ReadZip {
  top: string;
  entries: Map<string, Buffer>;
}

/** The two files that hold the moment of their own export, and so differ between two exports. */
const ownMoment = ['export.json', 'READ ME.txt'];

/** Fails unless `zip` holds the same paths as `like` and, but for {@link ownMoment}, the same bytes. */
function sameFiles(zip: Map<string, Buffer>, like: ReadZip, what: string): void {
  expectEqual([...zip.keys()], [...like.entries.keys()], `paths in ${what}`);
  for (const [path, bytes] of like.entries) {
    if (ownMoment.some((name) => path === `${like.top}/${name}`)) continue;
    expectEqual(zip.get(path)?.equals(bytes), true, `${path} in ${what}`);
  }
}

const notRunning =
  'error: the api isn’t running. Start it (docker compose up -d api) and run this with docker compose exec api paperstack …';

/** The export command's steps, `saras` being Sara's export of "Invoices 2026" through the api. */
export async function cliExports(saras: ReadZip): Promise<void> {
  const what = ['export', '--as', sara.email, '--folder', folderName];
  const zipName = `${saras.top}.zip`;
  await step(
    `docker compose exec api paperstack export --as ${sara.email} --folder "${folderName}" saves the ZIP into ./backups`,
    async () => {
      const ran = await paperstackIn('api', what);
      expectEqual(
        {
          status: ran.status,
          stderr: ran.stderr,
          ready: /^Export ready: (.+) \(5 documents, 0 left out, [^)]+\)\n$/.exec(ran.stdout)?.[1],
        },
        { status: 0, stderr: '', ready: `${backupsPath}/${zipName}` },
        `exit and output (${ran.stdout})`,
      );
    },
    0,
  );
  await step(
    'the saved ZIP is its owner’s only (600, owned by node), with no .partial left',
    async () => {
      const stat = await compose([
        'exec',
        '-T',
        'api',
        'stat',
        '-c',
        '%U %a',
        `${backupsPath}/${zipName}`,
      ]);
      expectEqual(stat.stdout.trim(), 'node 600', `owner and mode (${stat.stderr})`);
      expectEqual(await readdir(backupsFolder()), [zipName], 'the backups folder');
    },
  );
  let saved = new Map<string, Buffer>();
  await step('the saved ZIP holds the same files as Sara’s export through the api', async () => {
    await openBackups();
    saved = await unzip(await readFile(join(backupsFolder(), zipName)));
    sameFiles(saved, saras, 'the saved ZIP');
  });
  await step(
    'docker compose exec -T api paperstack export … --output - sends the same files',
    async () => {
      const sent = await paperstackBytes([...what, '--output', '-']);
      expectEqual(
        {
          status: sent.status,
          said: sent.stderr.startsWith(`Export ready: sent to standard output as ${zipName} (`),
        },
        { status: 0, said: true },
        `exit and output (${sent.stderr})`,
      );
      sameFiles(
        await unzip(sent.stdout),
        { top: saras.top, entries: saved },
        'the ZIP on standard output',
      );
    },
  );
  await step('paperstack export --organization as Ali, a Member, is refused', async () => {
    const ran = await paperstackIn('api', ['export', '--as', ali.email, '--organization']);
    expectEqual(
      { status: ran.status, stdout: ran.stdout, stderr: ran.stderr },
      { status: 1, stdout: '', stderr: "error: Your role doesn't allow this.\n" },
      'exit and output',
    );
  });
  await step('docker compose exec worker paperstack export is refused: start the api', async () => {
    const ran = await paperstackIn('worker', what);
    expectEqual(
      { status: ran.status, stdout: ran.stdout, refused: ran.stderr.includes(notRunning) },
      { status: 1, stdout: '', refused: true },
      `exit and output (${ran.stderr})`,
    );
  });
}

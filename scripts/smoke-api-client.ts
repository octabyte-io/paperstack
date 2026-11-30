// The api client in `pnpm smoke` (scripts/smoke.ts): the package is packed exactly as it will be
// published (`pnpm pack`), the tarball is installed into an empty temporary folder, and the example
// script it ships (packages/api-client/examples/file-invoice.ts) runs from there against the smoke
// stack on Node, Bun and Deno (Bun and Deno from their official Docker images, pinned), with an access
// token made through the api. Each run uploads "Invoice March.pdf" into "Finance", tags it "Paid" and
// downloads it back, which must match byte for byte; then Finance must hold every upload, tagged Paid.
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { realPdf } from '@paperstack/config/test-files';
import { makeToken } from './smoke-access-tokens.ts';
import { rootDir, runChecked } from './smoke-compose.ts';
import { expectEqual, get, sha256, step, webPort, webUrl } from './smoke-http.ts';

const clientPackage = '@octabyte-io/paperstack-api-client';
const example = 'file-invoice.ts';
const invoice = { name: 'Invoice March.pdf', bytes: realPdf(1024 * 1024) };
/** Where the example saves its download, next to the invoice. */
const downloadedCopy = 'Invoice March (downloaded).pdf';

/** The official images, pinned by version and digest so a new release can't change the run. */
const bunImage =
  'oven/bun:1.4.3@sha256:ec06c3b6cea04192ae6770c434f668ca41d343ad19fa6472216c7b48be39c598';
const denoImage =
  'denoland/deno:2.9.7@sha256:fa335acdf6b72106eda2cb6a8cb5f4187e7630e357467489db4b2e7352d5e432';

/** The api client packed as published and installed into the empty `folder`, the example next to it. */
async function installPacked(folder: string): Promise<void> {
  const packed = join(folder, 'packed');
  await mkdir(packed);
  await runChecked('pnpm', ['--filter', clientPackage, 'build'], { cwd: rootDir });
  await runChecked('pnpm', ['--filter', clientPackage, 'pack', '--pack-destination', packed], {
    cwd: rootDir,
  });
  const [tarball, ...more] = await readdir(packed);
  expectEqual(more.length, 0, 'tarballs packed besides the first');
  const project = join(folder, 'project');
  await mkdir(project);
  await writeFile(join(project, 'package.json'), '{ "private": true, "type": "module" }\n');
  await runChecked('npm', ['install', '--no-audit', '--no-fund', join(packed, tarball ?? '')], {
    cwd: project,
  });
  await copyFile(
    join(project, 'node_modules', clientPackage, 'examples', example),
    join(project, example),
  );
  await writeFile(join(project, invoice.name), invoice.bytes);
}

/** `docker run` of `image` with the example's folder as its working folder, on the host's network. */
function inDocker(project: string, image: string, command: string[]): [string, string[]] {
  const user = `${String(process.getuid?.() ?? 0)}:${String(process.getgid?.() ?? 0)}`;
  return [
    'docker',
    [
      'run',
      '--rm',
      '--network',
      'host',
      '--user',
      user,
      '--env',
      'HOME=/tmp',
      '--env',
      'DENO_DIR=/tmp/deno',
      '--env',
      'PAPERSTACK_URL',
      '--env',
      'PAPERSTACK_TOKEN',
      '--volume',
      `${project}:/example`,
      '--workdir',
      '/example',
      image,
      ...command,
    ],
  ];
}

/** How each runtime runs the example in `project`. */
function runtimes(project: string): Record<string, [string, string[]]> {
  return {
    Node: [process.execPath, [example]],
    Bun: inDocker(project, bunImage, ['bun', example]),
    Deno: inDocker(project, denoImage, [
      'deno',
      'run',
      '--allow-env=PAPERSTACK_URL,PAPERSTACK_TOKEN',
      `--allow-net=127.0.0.1:${webPort}`,
      '--allow-read=.',
      '--allow-write=.',
      example,
    ]),
  };
}

interface FiledDocument {
  id: string;
  fileName: string;
  folder: { name: string } | null;
  tags: { name: string }[];
}

/** Finance at the top holds every document of `ids`, each "Invoice March.pdf" tagged Paid. */
async function financeHoldsPaid(cookie: string, ids: string[]): Promise<void> {
  const folders = await get('/api/v1/folders', cookie);
  expectEqual(folders.status, 200, 'GET /api/v1/folders status');
  const finance = (
    JSON.parse(folders.body) as { items: { id: string; name: string; parentId: string | null }[] }
  ).items.find(({ name, parentId }) => name === 'Finance' && parentId === null);
  const listed = await get(`/api/v1/documents?folder=${finance?.id ?? ''}&limit=100`, cookie);
  expectEqual(listed.status, 200, 'GET /api/v1/documents status');
  const filed = (JSON.parse(listed.body) as { items: FiledDocument[] }).items;
  expectEqual(
    ids.map((id) => {
      const document = filed.find((one) => one.id === id);
      return {
        fileName: document?.fileName,
        paid: document?.tags.some(({ name }) => name === 'Paid'),
      };
    }),
    ids.map(() => ({ fileName: invoice.name, paid: true })),
    'the uploads in Finance',
  );
}

/**
 * Runs the example from the packed api client on Node, Bun and Deno with a token `owner` (signed in
 * with `cookie`) makes, and checks what it filed.
 */
export async function clientExampleRuns(
  owner: { password: string },
  cookie: string,
): Promise<void> {
  console.log('\nThe api client example, from the packed package, on Node, Bun and Deno');
  const { token } = await makeToken(owner, cookie, {
    name: 'Smoke api client example',
    scopes: ['documents:write', 'folders:write', 'tags:write'],
  });
  const folder = await mkdtemp(join(tmpdir(), 'paperstack-api-client-'));
  try {
    const project = join(folder, 'project');
    await step(
      'pnpm pack packs the api client as published, and the tarball installs into an empty folder',
      () => installPacked(folder),
      0,
    );
    const uploads: string[] = [];
    for (const [runtime, [command, args]] of Object.entries(runtimes(project))) {
      // Run once: trying again would upload another copy.
      await step(
        `the example files "${invoice.name}" in Finance on ${runtime}, and its download matches byte for byte`,
        async () => {
          const printed = await runChecked(command, args, {
            cwd: project,
            env: { ...process.env, PAPERSTACK_URL: webUrl, PAPERSTACK_TOKEN: token },
          });
          const id = /^Uploaded ".*" as document (\S+)$/m.exec(printed)?.[1];
          if (id === undefined) throw new Error(`the example printed no upload:\n${printed}`);
          uploads.push(id);
          expectEqual(
            /^Asking for a missing document answers 404 document_not_found$/m.test(printed),
            true,
            'the example handled document_not_found',
          );
          const downloaded = await readFile(join(project, downloadedCopy));
          expectEqual(sha256(downloaded), sha256(invoice.bytes), 'SHA-256 of the download');
          await rm(join(project, downloadedCopy));
        },
        0,
      );
    }
    await step('Finance holds the three uploads, each tagged Paid', () =>
      financeHoldsPaid(cookie, uploads),
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

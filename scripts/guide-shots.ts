// `pnpm guide-shots`: makes the User guide's pictures, by hand once per release (docs/releasing.md).
// Like `pnpm smoke`, it builds the production images and starts a fresh install from them under its
// own project name (compose.yaml only, with empty plugins, OCR languages and backups folders of its
// own), reads the setup code from the api log, and runs the picture run in Chromium
// (apps/web/playwright.guide-shots.config.ts): every picture a User guide page names, in light and
// dark, into docs/guide/user/images/. It always removes the project, its volumes and its folders.
// `pnpm guide-shots --no-build` uses images already loaded. Never part of `pnpm check` or `pnpm smoke`.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  composeOnChecked,
  envSettings,
  rootDir,
  runReleaseCheck,
  setupCodesIn,
  waitSeconds,
} from './smoke-compose.ts';

const project = 'paperstack-guide-shots';
const webPort = process.env['GUIDE_SHOTS_WEB_PORT'] ?? '3990';
const webUrl = `http://127.0.0.1:${webPort}`;

/** The install's own folders on this computer, made when it starts. */
const folders: Record<'PLUGINS_FOLDER' | 'OCR_LANGUAGES_FOLDER' | 'BACKUPS_FOLDER', string> = {
  PLUGINS_FOLDER: '',
  OCR_LANGUAGES_FOLDER: '',
  BACKUPS_FOLDER: '',
};

/** Runs `docker compose` on this project, printing to the terminal unless `output` is piped. */
function compose(args: string[], output: 'inherit' | 'pipe' = 'inherit'): Promise<string> {
  const settings = { WEB_PORT: webPort, SECRETS_KEY: envSettings['SECRETS_KEY'] ?? '', ...folders };
  return composeOnChecked(project, ['compose.yaml'], settings, args, output);
}

/** Starts a fresh install and answers the setup code its api logged. */
async function startInstall(build: boolean): Promise<string> {
  for (const name of Object.keys(folders) as (keyof typeof folders)[]) {
    folders[name] = await mkdtemp(join(tmpdir(), `${project}-`));
    // The api runs as uid 1000, which may not be this computer's user.
    await chmod(folders[name], 0o777);
  }
  const up = ['up', build ? '--build' : '--no-build', '--wait', '--wait-timeout'];
  await compose([...up, String(waitSeconds)]);
  const [code] = setupCodesIn(await compose(['logs', '--no-color', 'api'], 'pipe'));
  if (code === undefined) throw new Error('The api logged no setup code.');
  return code;
}

/** Runs the picture run on the install; throws when it fails. */
async function takePictures(setupCode: string): Promise<void> {
  const config = 'playwright.guide-shots.config.ts';
  const run = spawn(
    'pnpm',
    ['--filter', '@paperstack/web', 'exec', 'playwright', 'test', '--config', config],
    {
      cwd: rootDir,
      env: { ...process.env, GUIDE_SHOTS_URL: webUrl, GUIDE_SHOTS_SETUP_CODE: setupCode },
      stdio: 'inherit',
    },
  );
  const [status] = (await once(run, 'exit')) as [number | null];
  if (status !== 0) throw new Error(`the picture run exited with ${String(status)}`);
}

let removed = false;

/** Removes the project (containers, network, volumes) and its folders, once. */
async function removeInstall(): Promise<void> {
  if (removed) return;
  removed = true;
  console.log(`\nRemoving ${project} (containers, network, volumes)`);
  try {
    await compose(['down', '--volumes', '--remove-orphans']);
  } finally {
    for (const folder of Object.values(folders)) {
      if (folder) await rm(folder, { recursive: true, force: true });
    }
  }
}

await runReleaseCheck(
  async () => {
    await takePictures(await startInstall(!process.argv.includes('--no-build')));
    console.log('\nThe pictures are in docs/guide/user/images/: commit the changed ones.');
  },
  removeInstall,
  (line) => {
    console.log(`guide-shots: ${line}`);
  },
);

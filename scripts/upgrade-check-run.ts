// The steps of `pnpm upgrade-check`, loaded by scripts/upgrade-check.ts once WEB_PORT is set (see there).
import { readFile } from 'node:fs/promises';

import { ReleaseCheckRun } from './release-check-run.ts';
import { thisReleaseVersion } from './repo.ts';
import { rootDir, runChecked, runReleaseCheck } from './smoke-compose.ts';
import { expectEqual, statusIsAllUp, step } from './smoke-http.ts';
import { afterSwitchChecks, keptBeforeSwitch } from './upgrade-check-after.ts';
import { fill, setUpOwner, signInAgain } from './upgrade-check-fill.ts';
import {
  type Release,
  snapshotDifferences,
  startingRelease,
  upgradeCheckOptions,
} from './upgrade-check-plan.ts';
import { snapshotOf } from './upgrade-check-snapshot.ts';
import {
  buildTodaysImages,
  getRelease,
  hasImage,
  Install,
  paperstackImages,
  repository,
  todaysCompose,
} from './upgrade-check-stack.ts';
/** The most the whole check may take before it stops itself. */
const hardStopMs = 10 * 60 * 1000;

/**
 * Settings this release makes required that the release it starts from didn't have, added to the kept `.env`
 * just before the switch, as an admin does by its Upgrading page's steps. None so far.
 */
const newlyRequiredSettings: Readonly<Record<string, string>> = {};

const run = new ReleaseCheckRun('upgrade-check');
const { say } = run;
/** The run's install, once its `.env` is written: what the cleanup and the failure lines work on. */
let made: Install | undefined;

/** The repository's GitHub Releases, drafts included (the choice leaves them out). */
async function releases(): Promise<Release[]> {
  const listed = await runChecked(
    'gh',
    [
      ...['api', '--paginate', `repos/${repository}/releases`],
      ...['--jq', '.[] | "\\(.tag_name)\\t\\(.draft)"'],
    ],
    { cwd: rootDir },
  );
  return listed
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const [tag = '', draft] = line.split('\t');
      return { tag, draft: draft === 'true' };
    });
}

async function upgradeCheck(): Promise<void> {
  const options = upgradeCheckOptions(process.argv.slice(2));
  const own = thisReleaseVersion();
  const from = startingRelease(await releases(), own, options.from);
  if (from === undefined) {
    console.log('No earlier release: upgrade check skipped');
    return;
  }
  say(`upgrading from PaperStack ${from.text} to ${own.text}`);
  const todaysImages = paperstackImages(await readFile(todaysCompose, 'utf8'));
  if (options.build) {
    say(`building ${todaysImages.join(' and ')}`);
    await buildTodaysImages();
  }
  for (const image of todaysImages) {
    if (!hasImage(image)) {
      throw new Error(`Docker has no ${image}. Build it first, or run without --no-build.`);
    }
  }
  await run.makeFolder();
  const install = await Install.writeIn(run.folder);
  made = install;
  const releaseCompose = await getRelease(from.text, run.folder);
  say(`building Auto-tag from the sources of PaperStack ${from.text} into the plugins folder`);
  await install.buildReleaseAutoTag(from.text, run.folder);
  say(`starting PaperStack ${from.text} from its release's compose.yaml, on its images`);
  await install.runFrom(releaseCompose);
  const filled = await fill(install, await setUpOwner(install));
  const before = await snapshotOf(install, await signInAgain(), filled.auditUntil);
  expectEqual(before, filled.expected, `PaperStack ${from.text}'s snapshot after the fill`);
  const kept = await keptBeforeSwitch(install);
  say(`filled PaperStack ${from.text} and took its snapshot`);

  if (Object.keys(newlyRequiredSettings).length > 0)
    await install.addSettings(newlyRequiredSettings);
  say(`switching to today's compose.yaml (PaperStack ${own.text})`);
  await install.runFrom(todaysCompose);
  await step(`/status shows every row up, the api at version ${own.text}`, () =>
    statusIsAllUp(own.text),
  );
  const after = await snapshotOf(install, await signInAgain(), filled.auditUntil);
  const differences = snapshotDifferences(before, after);
  if (differences.length > 0) {
    throw new Error(`The snapshot changed in the upgrade:\n${differences.join('\n')}`);
  }
  say(`PaperStack ${own.text} shows exactly the snapshot PaperStack ${from.text} showed`);
  await afterSwitchChecks(install, filled, kept, own.text);
}

/** Removes the install and the run's folder. Synchronous, so it also runs on Ctrl+C and at the hard stop. */
function cleanUp(): void {
  made?.remove();
  run.removeFolder();
}

setTimeout(() => {
  console.error(`upgrade-check: stopped after ${String(hardStopMs / 60_000)} minutes`);
  made?.printLastLogLines();
  cleanUp();
  process.exit(1);
}, hardStopMs).unref();

await runReleaseCheck(
  async () => {
    try {
      await upgradeCheck();
    } catch (error) {
      made?.printLastLogLines();
      throw error;
    }
  },
  cleanUp,
  say,
);

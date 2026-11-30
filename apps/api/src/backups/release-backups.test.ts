import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type FreshInstall, startFreshInstall } from '../testing/backups.js';
import { expectTesseract } from '../testing/tesseract.js';
import { runCommand as paperstack } from '../testing/fake-terminal.js';
import {
  expectReleaseContents,
  keepReleaseBackup,
  keptReleaseBackups,
  makeReleaseBackup,
} from '../testing/release-backups.js';
import { paperstackVersion } from '../version.js';

// Each release keeps a tiny real backup that every later version must restore (ADR 0152): every
// kept one is restored onto a fresh install of this version, brought up to date by the normal
// migrations, and checked through the api. One made now from the same tiny install passes the
// same check, so the recipe and the check stay in step until the next release keeps its own.
//
// At a release, `KEEP_RELEASE_BACKUP=1` keeps the one made now as this version's (see
// docs/releasing.md).

await expectTesseract();

/** Restores `file` onto a fresh install, which it answers once its api is back, then checks it. */
async function restoredAndChecked(file: string, installs: FreshInstall[]): Promise<void> {
  const install = await startFreshInstall();
  installs.push(install);

  const ran = await paperstack(['restore', file], install.env, {
    queuePrefix: install.queuePrefix,
  });
  await install.restarted();

  expect(ran.err).toEqual([]);
  expect(ran.code).toBe(0);
  await expectReleaseContents(install.url(), install.databaseUrl);
}

describe('kept release backups restore into this version', () => {
  const installs: FreshInstall[] = [];
  let madeNow = '';

  beforeAll(async () => {
    madeNow = await makeReleaseBackup();
    if (process.env.KEEP_RELEASE_BACKUP === '1') keepReleaseBackup(madeNow, paperstackVersion);
  }, 240_000);

  afterAll(async () => {
    for (const install of installs) await install.stop();
  });

  it('restores the tiny install backed up by this version and finds all of it', async () => {
    await restoredAndChecked(madeNow, installs);
  }, 180_000);

  it.each(keptReleaseBackups())(
    'restores the backup kept by PaperStack $version and finds all of it',
    async ({ file }) => {
      await restoredAndChecked(file, installs);
    },
    180_000,
  );
});

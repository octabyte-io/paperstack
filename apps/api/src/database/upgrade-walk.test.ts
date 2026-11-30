import { afterAll, beforeAll, describe, it } from 'vitest';
import { startApi } from '../start-api.js';
import { walkPluginsFolder } from '../testing/plugins-survive.js';
import { expectStageSurvives } from '../testing/stage-survives.js';
import { type StageCopy, startingPoints, walkStartingPoints } from '../testing/starting-points.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';

// Upgrade checks start from frozen SQL fills of each stage, copied at every stage end (ADR 0132).
// The walk brings one database through every stage step by step; each stage's copy then jumps
// straight to the latest in one start, as someone skipping versions does.
describe('upgrading from where each stage ended', () => {
  let copies: StageCopy[] = [];
  let pluginsPath = '';

  beforeAll(async () => {
    copies = await walkStartingPoints();
    pluginsPath = (await walkPluginsFolder()).path;
  });

  afterAll(async () => {
    await Promise.all(copies.map(({ database }) => database.stop()));
  });

  it.each(startingPoints.map(({ name }, index) => ({ name, index })))(
    'the latest api keeps everything an install had at the end of $name',
    async ({ index }) => {
      const copy = copies[index];
      if (!copy) throw new Error('The walk made no copy of this stage');
      const databaseUrl = copy.database.getConnectionUri();
      // Every copy's api finds the plugins the walk installs, as a server keeps its plugins folder.
      const api = await startApi(
        testApiEnv(databaseUrl, {
          STORAGE_LOCAL_PATH: copy.storageFolder,
          PLUGINS_PATH: pluginsPath,
        }),
        { createApp: swapProviders() },
      );
      try {
        await expectStageSurvives(
          await api.getUrl(),
          databaseUrl,
          startingPoints.slice(0, index + 1),
        );
      } finally {
        await api.close();
      }
    },
  );
});

// Plugin jobs in `pnpm smoke` (scripts/smoke.ts), on the built images, through the web port, with
// the built "Auto-tag by file type" on (scripts/smoke-plugin-events.ts). Before the restart the
// owner clicks its "Tag existing documents" command: the run lists every document that isn't limited, ends
// finished with none failed, and every PDF, image and text file carries the tag of its type. After
// the api and the worker restart the run is just as it was. Then, with the worker stopped, a second
// click makes a run that waits; turning Auto-tag off stops it at once ("Plugin turned off"), and it
// stays stopped once the worker is back and Auto-tag is turned on again, having tagged nothing.
import { compose, waitSeconds } from './smoke-compose.ts';
import { expectEqual, get, post, step } from './smoke-http.ts';
import {
  autoTagOutlivesRestartUntilOff,
  turnAutoTagOff,
  turnAutoTagOn,
} from './smoke-plugin-events.ts';

/** How long the worker may take to start the plugin's process and work through every document. */
const runSeconds = 120;

const autoTag = '/api/v1/plugins/auto-tag';
const command = `${autoTag}/commands/tag-existing/run`;

/** A job run as the api answers it, with only what the steps compare. */
interface Run {
  id: string;
  state: string;
  itemCount: number;
  doneCount: number;
  failedCount: number;
  stoppedWhy: string | null;
  endedAt: string | null;
}

/** The facts of run `runId` the steps compare. */
async function runOf(cookie: string, runId: string): Promise<Run> {
  const answer = await get(`${autoTag}/runs/${runId}`, cookie);
  expectEqual(answer.status, 200, `GET ${autoTag}/runs/{run} status`);
  const { id, state, itemCount, doneCount, failedCount, stoppedWhy, endedAt } = JSON.parse(
    answer.body,
  ) as Run;
  return { id, state, itemCount, doneCount, failedCount, stoppedWhy, endedAt };
}

/** Clicks "Tag existing documents" as `cookie`, once, and answers the run it made, waiting. */
async function clickTagExisting(cookie: string, what: string): Promise<string> {
  let runId = '';
  await step(
    `POST ${command} starts a run of Tag existing documents${what}`,
    async () => {
      const started = await post(command, {}, cookie);
      expectEqual(started.status, 200, `POST ${command} status`);
      const { id, state } = JSON.parse(started.body) as Run;
      expectEqual(state, 'waiting', 'state');
      runId = id;
    },
    0,
  );
  return runId;
}

/**
 * Every document a plugin sees, page after page, with the names of its tags: all the owner sees
 * but limited ones (ADR 0061).
 */
async function everyDocument(cookie: string) {
  const documents: { title: string; mimeType: string; tags: string[] }[] = [];
  let cursor: string | null = null;
  do {
    const answer = await get(
      `/api/v1/documents?limit=100${cursor === null ? '' : `&cursor=${cursor}`}`,
      cookie,
    );
    expectEqual(answer.status, 200, 'GET /api/v1/documents status');
    const page = JSON.parse(answer.body) as {
      items: { title: string; mimeType: string; limited: boolean; tags: { name: string }[] }[];
      nextCursor: string | null;
    };
    for (const { title, mimeType, limited, tags } of page.items) {
      if (!limited) documents.push({ title, mimeType, tags: tags.map(({ name }) => name) });
    }
    cursor = page.nextCursor;
  } while (cursor !== null);
  return documents;
}

/** The tag Auto-tag gives a file of type `mimeType` in the smoke stack (its PDF tag renamed Scans). */
function tagOf(mimeType: string): string | undefined {
  if (mimeType === 'application/pdf') return 'Scans';
  if (mimeType.startsWith('image/')) return 'Image';
  if (mimeType === 'text/plain' || mimeType === 'text/markdown') return 'Text';
  return undefined;
}

/**
 * Before the restart, with Auto-tag on: the owner clicks "Tag existing documents"; the run ends
 * finished with an item for every document, and each PDF, image and text file has its tag.
 * Answers the run as it ended.
 */
export async function existingDocumentsAreTagged(cookie: string): Promise<Run> {
  const runId = await clickTagExisting(cookie, '');
  let ended: Run | undefined;
  await step(
    'the run of Tag existing documents ends finished, every document it sees one item, none failed',
    async () => {
      const run = await runOf(cookie, runId);
      const documents = await everyDocument(cookie);
      expectEqual(
        { state: run.state, failed: run.failedCount, items: run.itemCount, done: run.doneCount },
        { state: 'finished', failed: 0, items: documents.length, done: documents.length },
        'run',
      );
      ended = run;
    },
    runSeconds,
  );
  await step('every PDF, image and text file carries the tag of its file type', async () => {
    const untagged = (await everyDocument(cookie))
      .filter(({ mimeType, tags }) => {
        const tag = tagOf(mimeType);
        return tag !== undefined && !tags.includes(tag);
      })
      .map(({ title }) => title);
    expectEqual(untagged, [], 'documents without the tag of their type');
  });
  if (!ended) throw new Error('The run of Tag existing documents never ended');
  return ended;
}

/**
 * After the restart, with Auto-tag on: the run started before it is just as it ended. Then a run
 * made while the worker is stopped waits, and turning Auto-tag off stops it; it stays stopped with
 * nothing done once the worker is back and Auto-tag is on again. Then Auto-tag's own checks after
 * the restart run, which end with it off. Answers the id of the PNG those checks upload.
 */
export async function autoTagAndItsRunsOutliveRestart(
  cookie: string,
  before: Run,
): Promise<string> {
  await step(
    'the run of Tag existing documents is just as it ended after the restart',
    async () => {
      expectEqual(await runOf(cookie, before.id), before, 'run');
    },
  );

  console.log('\nThe worker stops, with Auto-tag on');
  await compose('stop', 'worker');
  const runId = await clickTagExisting(cookie, ' while the worker is stopped');
  await step('the run made while the worker is stopped is still waiting', async () => {
    expectEqual((await runOf(cookie, runId)).state, 'waiting', 'state');
  });
  await turnAutoTagOff(cookie, ", though the worker can't run its clean-up");
  const stopped = (run: Run) => ({
    state: run.state,
    stoppedWhy: run.stoppedWhy,
    done: run.doneCount,
    failed: run.failedCount,
  });
  const offStopped = { state: 'stopped', stoppedWhy: 'plugin_off', done: 0, failed: 0 };
  await step('turning Auto-tag off stopped the waiting run, as "Plugin turned off"', async () => {
    expectEqual(stopped(await runOf(cookie, runId)), offStopped, 'run');
  });

  await compose('up', '--no-build', '--wait', '--wait-timeout', String(waitSeconds), 'worker');
  await turnAutoTagOn(cookie, 'back on');
  // The worker takes the run's queued step in at once; a few seconds show it doesn't wake it up.
  await new Promise((resolve) => setTimeout(resolve, 5000));
  await step(
    'the stopped run stays stopped with the worker back and Auto-tag on again',
    async () => {
      expectEqual(stopped(await runOf(cookie, runId)), offStopped, 'run');
    },
  );
  return autoTagOutlivesRestartUntilOff(cookie);
}

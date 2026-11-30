// Auto-tag's plugin points (tab, fact line, list action, row-menu item and settings section) in
// `pnpm smoke` (scripts/smoke.ts), on the built images, through the web port, with Auto-tag by file
// type on (scripts/smoke-auto-tag.ts). Before the restart, right
// after Auto-tag is turned on and has tagged a PDF "PDF" (before its PDF tag is renamed),
// `GET /api/v1/plugin-ui` lists Auto-tag's "Auto-tag history" tab, its "Auto-tagged" fact line, its
// "Re-tag" list action and its "Re-tag" row-menu item for the Owner; its "Auto-tag" settings
// section comes only in the Owner's plugin read, a Member being refused that read. Its `facts` call
// answers "PDF" for the PDF it tagged. The owner takes the Text tag off two text files and starts
// the Re-tag list action on them: the run ends finished once the worker has run it, both files
// carry Text again, the start is one `plugin.list_action_run` entry naming the owner and the count
// 2, and every tag added to them names Auto-tag as its doer. Its `rules` settings call answers the
// Owner and refuses an access token with `403`. After the api and the worker restart the owner
// still reads the run's result; once Auto-tag is off its fact call and its list action start
// nothing (`409 plugin_off`) and `plugin-ui` lists nothing of it.
import { isAutoTagged } from './smoke-plugin-events.ts';
import { uploadOnce as upload } from './smoke-file-texts.ts';
import { expectEqual, get, joinedTeammate, post, step, webUrl } from './smoke-http.ts';

const reTag = '/api/v1/plugin-list-actions/auto-tag/retag-many';

/** How long the worker may take to start the plugin's process and run a list action's items. */
const runSeconds = 120;

/** A list action's run as the person who started it reads it, with only what the steps compare. */
interface StartedRun {
  id: string;
  state: string;
  itemCount: number;
  doneCount: number;
  failedCount: number;
  failedDocumentIds: string[];
}

/** What the steps before the restart leave for those after it: the list action's run as it ended. */
export type PointsBeforeRestart = StartedRun;

/** The run `runId` of Auto-tag's list actions, as the owner (`cookie`), who started it, reads it. */
async function startedRun(cookie: string, runId: string): Promise<StartedRun> {
  const answer = await get(`/api/v1/plugin-list-actions/auto-tag/runs/${runId}`, cookie);
  expectEqual(answer.status, 200, 'GET /api/v1/plugin-list-actions/{plugin}/runs/{run} status');
  const run = JSON.parse(answer.body) as StartedRun;
  const { id, state, itemCount, doneCount, failedCount, failedDocumentIds } = run;
  return { id, state, itemCount, doneCount, failedCount, failedDocumentIds };
}

/** Runs Auto-tag's call `call` as `headers` (a cookie or a token), on `documentId` if given. */
async function runCall(headers: Record<string, string>, call: string, documentId?: string) {
  const response = await fetch(`${webUrl}/api/v1/plugin-calls/auto-tag/${call}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(documentId === undefined ? {} : { documentId }),
    signal: AbortSignal.timeout(15_000),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/** The keys and labels of Auto-tag's tab, fact line, list action and row-menu entries in `plugin-ui`, as `cookie` gets them. */
async function autoTagPoints(cookie: string) {
  const answer = await get('/api/v1/plugin-ui', cookie);
  expectEqual(answer.status, 200, 'GET /api/v1/plugin-ui status');
  type Entry = { key: string; title?: string; label?: string; call?: string; job?: string };
  const listed = (
    JSON.parse(answer.body) as {
      plugins: ({ name: string } & Record<'tabs' | 'facts' | 'listActions' | 'rowMenu', Entry[]>)[];
    }
  ).plugins.find(({ name }) => name === 'auto-tag');
  const shown = (entries: Entry[] = []) =>
    entries.map(({ key, title, label, call, job }) => ({ key, name: title ?? label, call, job }));
  return {
    tabs: shown(listed?.tabs),
    facts: shown(listed?.facts),
    listActions: shown(listed?.listActions),
    rowMenu: shown(listed?.rowMenu),
  };
}

/** Checks `plugin-ui` lists Auto-tag's points for the owner, and its settings section only to them. */
async function pointsAreListed(cookie: string): Promise<void> {
  await step(
    'GET /api/v1/plugin-ui lists Auto-tag’s Auto-tag history tab, Auto-tagged fact line, Re-tag list action and Re-tag row-menu item for the Owner',
    async () => {
      expectEqual(
        await autoTagPoints(cookie),
        {
          tabs: [{ key: 'history', name: 'Auto-tag history', call: 'history', job: undefined }],
          facts: [{ key: 'tagged', name: 'Auto-tagged', call: 'facts', job: undefined }],
          listActions: [
            { key: 'retag-many', name: 'Re-tag', call: undefined, job: 'tag-existing' },
          ],
          rowMenu: [{ key: 'retag-row', name: 'Re-tag', call: 'retag', job: undefined }],
        },
        'Auto-tag’s points',
      );
    },
  );
  await step(
    'Auto-tag’s Auto-tag settings section comes in the Owner’s plugin read, and a Member gets 403 not_allowed for that read',
    async () => {
      const read = await get('/api/v1/plugins/auto-tag', cookie);
      expectEqual(read.status, 200, 'GET /api/v1/plugins/auto-tag status');
      const { settingsSection } = JSON.parse(read.body) as {
        settingsSection: { key: string; title: string; settingsCalls: string[] } | null;
      };
      expectEqual(
        { key: settingsSection?.key, title: settingsSection?.title },
        { key: 'rules', title: 'Auto-tag' },
        'settings section',
      );
      const member = await joinedMember(cookie);
      const refused = await get('/api/v1/plugins/auto-tag', member);
      expectEqual(
        { status: refused.status, code: (JSON.parse(refused.body) as { code?: unknown }).code },
        { status: 403, code: 'not_allowed' },
        'the Member’s plugin read',
      );
    },
    0,
  );
}

/** The Member the owner invites here, whom later steps (scripts/smoke-ocr.ts) sign in as. */
export const smokeMember = {
  email: 'member@smoke.example',
  role: 'member',
  name: 'Smoke Member',
  password: 'green ferries cross 9 slow rivers',
} as const;

/** A Member the owner invites, joined with the invite link; answers their cookie. */
function joinedMember(cookie: string): Promise<string> {
  return joinedTeammate(cookie, smokeMember);
}

/** Takes the Text tag off `documentIds` as the owner, so only the list action puts it back. */
async function textTagTakenOff(cookie: string, documentIds: string[]): Promise<void> {
  await step('the owner takes the Text tag off both text files', async () => {
    const found = await get('/api/v1/tags?name=Text', cookie);
    const text = (JSON.parse(found.body) as { items: { id: string; name: string }[] }).items.find(
      ({ name }) => name === 'Text',
    );
    const changed = await post(
      '/api/v1/documents/tags',
      { documentIds, remove: [text?.id ?? ''] },
      cookie,
    );
    expectEqual(changed.status, 200, 'POST /api/v1/documents/tags status');
  });
}

/** The names of the tags on document `documentId`. */
async function tagNamesOf(cookie: string, documentId: string): Promise<string[]> {
  const answer = await get(`/api/v1/documents/${documentId}`, cookie);
  expectEqual(answer.status, 200, 'GET /api/v1/documents/{id} status');
  return (JSON.parse(answer.body) as { tags: { name: string }[] }).tags.map(({ name }) => name);
}

/**
 * Runs Re-tag on two text files whose Text tag the owner took off: the run ends finished, both
 * carry Text again, the start is the owner's with the count and the tags are Auto-tag's. Answers
 * the run as it ended.
 */
async function listActionRetags(cookie: string): Promise<StartedRun> {
  const files = [
    await upload(cookie, { name: 'smoke-points-1.txt', bytes: Buffer.from('Points one\n') }),
    await upload(cookie, { name: 'smoke-points-2.txt', bytes: Buffer.from('Points two\n') }),
  ];
  for (const [index, id] of files.entries()) {
    await isAutoTagged(cookie, id, 'Text', `text file ${String(index + 1)} of the list action`);
  }
  await textTagTakenOff(cookie, files);
  let runId = '';
  // Sent once: every start is a new run.
  await step(
    `POST ${reTag} starts one run of Re-tag on the 2 text files, waiting`,
    async () => {
      const started = await post(reTag, { documentIds: files }, cookie);
      expectEqual(started.status, 200, `POST ${reTag} status`);
      const run = JSON.parse(started.body) as StartedRun;
      expectEqual(
        { state: run.state, items: run.itemCount },
        { state: 'waiting', items: 2 },
        'run',
      );
      runId = run.id;
    },
    0,
  );
  let ended: StartedRun | undefined;
  await step(
    'the list action’s run ends finished once the worker runs it, both items done',
    async () => {
      const run = await startedRun(cookie, runId);
      expectEqual(
        { state: run.state, done: run.doneCount, failed: run.failedCount },
        { state: 'finished', done: 2, failed: 0 },
        'run',
      );
      ended = run;
    },
    runSeconds,
  );
  await step('both text files carry the Text tag again', async () => {
    expectEqual(
      await Promise.all(files.map((id) => tagNamesOf(cookie, id))),
      [['Text'], ['Text']],
      'tags',
    );
  });
  await startAndChangesAreAudited(cookie, runId, files);
  if (!ended) throw new Error('The list action’s run never ended');
  return ended;
}

/** One audit entry, with only what the steps compare. */
interface Entry {
  doer: { kind: string; userId: string | null; pluginName: string | null };
  details: Record<string, unknown>;
}

/** The audit entries `query` lists, as the owner (`cookie`) reads them. */
async function auditEntries(cookie: string, query: string): Promise<Entry[]> {
  const answer = await get(`/api/v1/audit-entries?${query}`, cookie);
  expectEqual(answer.status, 200, 'GET /api/v1/audit-entries status');
  return (JSON.parse(answer.body) as { items: Entry[] }).items;
}

/**
 * The run's start is one `plugin.list_action_run` entry naming the owner and the count, and every
 * tag added to `files` names Auto-tag as its doer.
 */
async function startAndChangesAreAudited(
  cookie: string,
  runId: string,
  files: string[],
): Promise<void> {
  await step(
    'the start is one plugin.list_action_run entry naming the owner, Re-tag and 2 documents; each tag added to the files names Auto-tag as its doer',
    async () => {
      const me = await get('/api/v1/me', cookie);
      const ownerId = (JSON.parse(me.body) as { user: { id: string } }).user.id;
      const starts = await auditEntries(cookie, 'activity=plugin.list_action_run');
      expectEqual(
        starts
          .filter(({ details }) => details['run'] === runId)
          .map(({ doer, details }) => ({
            doer: doer.kind,
            userId: doer.userId,
            action: details['action'],
            documents: details['documents'],
          })),
        [{ doer: 'person', userId: ownerId, action: 'retag-many', documents: 2 }],
        'list action starts',
      );
      for (const id of files) {
        const added = await auditEntries(cookie, `subject=${id}&activity=document.tag_added`);
        // One by the upload's event, one by the list action.
        expectEqual(
          added.map(({ doer }) => `${doer.kind}:${String(doer.pluginName)}`),
          ['plugin:auto-tag', 'plugin:auto-tag'],
          'doers of the tags added',
        );
      }
    },
  );
}

/** Its `rules` settings call answers the Owner, and an access token gets `403`. */
async function rulesAnswerOnlyTheOwner(cookie: string, token: string): Promise<void> {
  await step(
    'Auto-tag’s rules settings call answers the Owner with its rule preview, its PDF tag PDF',
    async () => {
      const ran = await runCall({ cookie }, 'rules');
      expectEqual(ran.status, 200, 'POST /api/v1/plugin-calls/auto-tag/rules status');
      const { groups } = ran.body['answer'] as { groups: { group: string; tagName: string }[] };
      expectEqual(groups.find(({ group }) => group === 'pdf')?.tagName, 'PDF', 'PDF tag');
    },
  );
  await step('an access token gets 403 not_for_access_tokens for the rules call', async () => {
    const refused = await runCall({ authorization: `Bearer ${token}` }, 'rules');
    expectEqual(
      { status: refused.status, code: refused.body['code'] },
      { status: 403, code: 'not_for_access_tokens' },
      'refusal',
    );
  });
}

/**
 * Before the restart, with Auto-tag on, as the owner (`cookie`), `pdf` being the PDF it tagged and
 * `token` an access token: its points are listed, its fact answers, its list action re-tags two
 * files and its settings call answers only the Owner. Answers the list action's run as it ended.
 */
export async function pluginPointsBeforeRestart(
  cookie: string,
  pdf: string,
  token: string,
): Promise<PointsBeforeRestart> {
  await pointsAreListed(cookie);
  await step('Auto-tag’s facts call answers "PDF" for the PDF it tagged', async () => {
    const ran = await runCall({ cookie }, 'facts', pdf);
    expectEqual(
      { status: ran.status, facts: ran.body['facts'] },
      { status: 200, facts: { tagged: { value: 'PDF' } } },
      'facts answer',
    );
  });
  const run = await listActionRetags(cookie);
  await rulesAnswerOnlyTheOwner(cookie, token);
  return run;
}

/** After the api and the worker restart, the owner who started the list action reads its result. */
export async function pluginPointsAfterRestart(
  cookie: string,
  before: PointsBeforeRestart,
): Promise<void> {
  await step(
    'after the restart the owner still reads the list action’s run, just as it ended',
    async () => {
      expectEqual(await startedRun(cookie, before.id), before, 'run');
    },
  );
}

/** Once Auto-tag is off, its fact call and its list action start nothing, and nothing is listed. */
export async function pluginPointsLeftOutAutoTagOff(cookie: string, pdf: string): Promise<void> {
  await step(
    'with Auto-tag off its facts call and its Re-tag list action get 409 plugin_off, and plugin-ui lists none of its points',
    async () => {
      const fact = await runCall({ cookie }, 'facts', pdf);
      const start = await post(reTag, { documentIds: [pdf] }, cookie);
      expectEqual(
        {
          fact: { status: fact.status, code: fact.body['code'] },
          start: {
            status: start.status,
            code: (JSON.parse(start.body) as { code?: unknown }).code,
          },
          points: await autoTagPoints(cookie),
        },
        {
          fact: { status: 409, code: 'plugin_off' },
          start: { status: 409, code: 'plugin_off' },
          points: { tabs: [], facts: [], listActions: [], rowMenu: [] },
        },
        'with Auto-tag off',
      );
    },
  );
}

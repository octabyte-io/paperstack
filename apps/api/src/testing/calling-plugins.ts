import type { RecordingLogger } from './recording-logger.js';
import type { TestPluginsFolder } from './plugins-folder.js';
import { testManifest } from './plugins-folder.js';

// Test-only plugins that call PaperStack through `ctx.api` (never in the repo's plugins folder).
// On each new document they read it through `ctx.api`, then do what its file name starts with,
// logging how each call went as JSON, so a test reads from the worker's log what the plugin's own
// process saw:
// - `rename …`: renames the document to `<title> (seen)`;
// - `delete <id>…`: moves document `<id>` to the trash;
// - `wait …`: calls again and again until a call is refused, then logs that refusal;
// - `signal …`: waits for `ctx.signal`, then calls once without and once with a signal of its own;
// - anything else: only the read.

/** How one `ctx.api` call went: `ok`, or the refusal's status and code, or the error's name. */
export interface Called {
  /** The document whose event the call was made for. */
  documentId: string;
  step: string;
  outcome: 'ok' | { status: number | null; code: string | null; name: string };
}

const calledPrefix = 'Called ';

const callerCode = `const outcomeOf = (error) => ({
  status: typeof error.status === 'number' ? error.status : null,
  code: typeof error.code === 'string' ? error.code : null,
  name: error.name,
});
const attempt = async (ctx, documentId, step, call) => {
  let outcome = 'ok';
  try {
    await call();
  } catch (error) {
    outcome = outcomeOf(error);
  }
  ctx.log.info(${JSON.stringify(calledPrefix)} + JSON.stringify({ documentId, step, outcome }));
  return outcome === 'ok';
};
const created = async (event, ctx) => {
  const id = event.subject.id;
  let document;
  const read = await attempt(ctx, id, 'read', async () => {
    document = await ctx.api.request('GET /api/v1/documents/{id}', { path: { id } });
  });
  if (!read) return;
  const name = document.fileName;
  if (name.startsWith('rename')) {
    await attempt(ctx, id, 'rename', () =>
      ctx.api.request('PATCH /api/v1/documents/{id}', {
        path: { id },
        body: { title: document.title + ' (seen)' },
      }),
    );
  } else if (name.startsWith('delete ')) {
    const target = name.slice('delete '.length, 'delete '.length + 36);
    await attempt(ctx, id, 'delete', () =>
      ctx.api.request('DELETE /api/v1/documents/{id}', { path: { id: target } }),
    );
  } else if (name.startsWith('wait')) {
    while (await attempt(ctx, id, 'again', () => ctx.api.request('GET /api/v1/documents/{id}', { path: { id } }))) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  } else if (name.startsWith('signal')) {
    await new Promise((resolve) => ctx.signal.addEventListener('abort', resolve, { once: true }));
    await attempt(ctx, id, 'after signal', () =>
      ctx.api.request('GET /api/v1/documents/{id}', { path: { id } }),
    );
    await attempt(ctx, id, 'own signal', () =>
      ctx.api.request('GET /api/v1/documents/{id}', { path: { id } }, { signal: new AbortController().signal }),
    );
  }
};
export default { events: { 'document.created': created } };
`;

/** Adds the calling plugin `name` to `folder`, its manifest asking for `scopes`. */
export async function addCaller(
  folder: TestPluginsFolder,
  name: string,
  scopes: readonly string[] = ['documents:write'],
): Promise<void> {
  await folder.add(name, {
    manifest: testManifest(name, { scopes, events: ['document.created'] }),
    code: callerCode,
  });
}

/** Every call the calling plugin `name` logged in `logger`, oldest first. */
export function calledBy(logger: RecordingLogger, name: string): Called[] {
  return logger
    .from(`plugin:${name}`)
    .filter(({ message }) => message.startsWith(calledPrefix))
    .map(({ message }) => JSON.parse(message.slice(calledPrefix.length)) as Called);
}

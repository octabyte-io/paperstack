import { vi } from 'vitest';
import { readAuditLog, readEntry } from './audit.js';
import { callApi } from './folder-access.js';
import { type PluginStack, postPlugin } from './plugin-stack.js';
import { filePart } from './upload-harness.js';

// The steps tests of events reaching plugins take on a running plugin stack.

const waitUntil = <T>(check: () => T | Promise<T>, timeout = 15_000) =>
  vi.waitFor(check, { timeout, interval: 50 });

/** The parts of a stack the steps below use. */
export function stepsOn(stack: () => PluginStack) {
  const post = (path: string, body?: unknown) =>
    postPlugin(stack().url, stack().cookie, path, body);

  /** Installs plugin `name` and turns it on, approving `scopes`. */
  const turnOn = async (name: string, scopes: readonly string[] = ['documents:read']) => {
    const installed = await post(`${name}/install`);
    if (installed.status !== 200 && installed.status !== 409)
      throw new Error(
        `Installing ${name} answered ${String(installed.status)}: ${JSON.stringify(installed.body)}`,
      );
    const enabled = await post(`${name}/enable`, { approvedScopes: scopes });
    if (enabled.status !== 200)
      throw new Error(
        `Turning on ${name} answered ${String(enabled.status)}: ${JSON.stringify(enabled.body)}`,
      );
  };

  const turnOff = async (name: string) => {
    const disabled = await post(`${name}/disable`);
    if (disabled.status !== 200)
      throw new Error(`Turning off ${name} answered ${String(disabled.status)}`);
  };

  /** Uploads a small text file named `name` (into `folderId`, when given); answers its document id. */
  const upload = async (name: string, folderId?: string) => {
    const answer = await stack().upload(
      [filePart(name, Buffer.from(`The text of ${name}`), 'text/plain')],
      folderId === undefined ? '' : `?folder=${folderId}`,
    );
    if (answer.status !== 201) throw new Error(`Uploading answered ${String(answer.status)}`);
    return String(answer.body.id);
  };

  /** Changes document `documentId` with `body`, as the owner or with the `headers` given. */
  const edit = async (documentId: string, body: unknown, headers?: Record<string, string>) => {
    const response = await fetch(`${stack().url}/api/v1/documents/${documentId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', ...(headers ?? { cookie: stack().cookie }) },
      body: JSON.stringify(body),
    });
    if (response.status !== 200)
      throw new Error(`Editing answered ${String(response.status)}: ${await response.text()}`);
  };

  /** Makes a folder named `name` at the top; answers its id. */
  const makeFolder = async (name: string) => {
    const made = await callApi(stack().url, stack().cookie, 'POST', '/api/v1/folders', {
      name,
      parentId: null,
    });
    return (JSON.parse(made.text) as { id: string }).id;
  };

  /**
   * The event panel of the newest entry of `activity` about document `documentId`, once the worker
   * read its event.
   */
  const panelOf = (activity: string, documentId: string) =>
    waitUntil(async () => {
      const entries = await readAuditLog(stack().url, stack().cookie, `activity=${activity}`);
      const entry = entries.find(({ subject }) => subject.id === documentId);
      if (!entry) throw new Error(`No ${activity} entry about ${documentId} yet`);
      const { event } = await readEntry(stack().url, stack().cookie, entry.id);
      if (!event?.kept) throw new Error('The event is not kept');
      if (event.status === 'waiting' && event.handlers.length === 0)
        throw new Error('Not read yet');
      return event;
    });

  /** The line of handler `handler` in the panel of the newest `activity` entry about `documentId`. */
  const lineOf = async (activity: string, documentId: string, handler: string) =>
    (await panelOf(activity, documentId)).handlers.find(({ name }) => name === handler);

  return { post, turnOn, turnOff, upload, edit, makeFolder, panelOf, lineOf };
}

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDocuments } from '../testing/documents.js';
import {
  addExtensionPointsCheck,
  extensionPointsCheck,
} from '../testing/extension-points-plugin.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { type PluginStack, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';

// Plugin facts (ADR 0107): a fact line's value comes from one `read` call answering `{ lineKey:
// text or null }`. The api judges each line of the answer on its own: a value too long, of the
// wrong shape or missing makes only that line "couldn't answer", and a slow or failing call
// fails only the lines it answers.

describe('the plugin facts a call answers', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);
  const documents: Record<string, string> = {};

  beforeAll(async () => {
    await addExtensionPointsCheck(folder);
    stack = await startPluginStack({ folder });
    await steps.turnOn(extensionPointsCheck, ['documents:read']);
    const titles = ['Invoice', 'Long notes', 'Shaped badly', 'Unsaid', 'Listed', 'Slow one'];
    const ids = await addDocuments(stack.databaseUrl, stack.owner, titles.length + 1);
    for (const [index, title] of [...titles, 'Broken'].entries()) {
      const id = ids[index] ?? '';
      documents[title] = id;
      await stack.sql('update documents set title = $1 where id = $2', [title, id]);
    }
  });

  afterAll(async () => {
    await stack.stop();
  });

  /** Runs call `call` on the document titled `title` as the Owner: status and body. */
  async function ask(call: string, title: string) {
    const response = await fetch(
      `${stack.url}/api/v1/plugin-calls/${extensionPointsCheck}/${call}`,
      {
        method: 'POST',
        headers: { cookie: stack.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ documentId: documents[title] }),
      },
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  it('gives each line the call answers its text', async () => {
    expect(await ask('facts', 'Invoice')).toMatchObject({
      status: 200,
      body: {
        facts: { checked: { value: 'Checked Invoice' }, marked: { value: 'No' } },
      },
    });
  });

  it('hides a line answered null, the other line shown', async () => {
    expect((await ask('facts', 'Unsaid')).body.facts).toEqual({
      checked: { value: null },
      marked: { value: 'No' },
    });
  });

  it('fails only the line whose text is over 200 characters', async () => {
    expect((await ask('facts', 'Long notes')).body.facts).toEqual({
      checked: { failed: true },
      marked: { value: 'No' },
    });
  });

  it('fails only the line answered something other than one line of text or null', async () => {
    expect((await ask('facts', 'Shaped badly')).body.facts).toEqual({
      checked: { value: 'Yes' },
      marked: { failed: true },
    });
  });

  it('fails every line of a call that answered no object of lines', async () => {
    expect((await ask('facts', 'Listed')).body.facts).toEqual({
      checked: { failed: true },
      marked: { failed: true },
    });
  });

  it('fails a slow or failing call alone, the lines of another call still answered', async () => {
    expect(await ask('facts', 'Slow one')).toMatchObject({
      status: 504,
      body: { code: 'plugin_call_timed_out' },
    });
    expect(await ask('facts', 'Broken')).toMatchObject({
      status: 502,
      body: { code: 'plugin_call_failed' },
    });
    for (const title of ['Slow one', 'Broken']) {
      expect((await ask('notes', title)).body.facts).toEqual({ noted: { value: 'Noted' } });
    }
  });

  it('judges no lines for a call no fact line names', async () => {
    const { status, body } = await ask('peek', 'Invoice');
    expect(status).toBe(200);
    expect(body).not.toHaveProperty('facts');
  });
});

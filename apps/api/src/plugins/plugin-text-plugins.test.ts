import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bearer } from '../testing/access-tokens.js';
import { addListener, heardBy } from '../testing/listening-plugins.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { deletePlugin, type PluginStack, startPluginStack } from '../testing/plugin-stack.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { handInText, readText } from '../testing/plugin-texts.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { shortDeliveryTimings } from '../testing/stand-in-handlers.js';

const waitUntil = <T>(check: () => T | Promise<T>, timeout = 15_000) =>
  vi.waitFor(check, { timeout, interval: 50 });

// Plugin text seen from the plugins' side, on the real api and worker: who hears that text was
// handed in (ADR 0067), and that the text belongs to the plugin's fixed name, not its install
// (ADR 0114).
describe('plugin text and the plugins around it', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await addListener(folder, 'ocr', {
      scopes: ['documents:write'],
      events: ['version.text_saved'],
    });
    await addListener(folder, 'reader', { events: ['version.text_saved'] });
    stack = await startPluginStack({
      folder,
      workerLogger: workerLog,
      deliveryTimings: shortDeliveryTimings({ firstRetryMs: 50 }),
    });
    await steps.turnOn('ocr', ['documents:write']);
    await steps.turnOn('reader');
  });

  afterAll(async () => {
    await stack.stop();
  });

  /** Hands in `text` for version 1 of document `id` as OCR, with a token made now. */
  const handIn = async (id: string, text: string) =>
    handInText(stack.url, id, text, {
      headers: bearer(await addPluginToken(stack, { name: 'ocr' })),
    });

  /** The plugin texts of document `id`'s current version, as plugin and text. */
  const pluginTextsOf = async (id: string) =>
    (
      (await readText(stack.url, stack.cookie, `${id}/text`)).body.pluginTexts as {
        plugin: string;
        text: string;
      }[]
    ).map(({ plugin, text }) => ({ plugin, text }));

  it('tells another plugin that may see the document, never the plugin that handed the text in', async () => {
    const id = await steps.upload('Receipt.txt');
    const [version] = await stack.sql(
      'select id::text from document_versions where document_id = $1',
      [id],
    );

    expect((await handIn(id, 'Starbucks')).status).toBe(200);

    await waitUntil(() => {
      expect(
        heardBy(workerLog, 'reader')
          .filter(({ event }) => event.subject.id === id)
          .map(({ event }) => ({ name: event.name, version: event.version, data: event.data })),
      ).toEqual([
        { name: 'version.text_saved', version: 1, data: { versionId: version?.id, plugin: 'ocr' } },
      ]);
    });
    expect(await steps.lineOf('version.text_saved', id, 'plugin:ocr')).toBeUndefined();
    expect(heardBy(workerLog, 'ocr')).toEqual([]);
  });

  it('keeps the text when the plugin is turned off and uninstalled with its data deleted, and gives it back on reinstall', async () => {
    const id = await steps.upload('Ticket.txt');
    await handIn(id, 'Platform 9');

    await steps.turnOff('ocr');
    expect(await pluginTextsOf(id)).toEqual([{ plugin: 'ocr', text: 'Platform 9' }]);
    expect((await deletePlugin(stack.url, stack.cookie, 'ocr', 'delete')).status).toBe(204);
    expect(await pluginTextsOf(id)).toEqual([{ plugin: 'ocr', text: 'Platform 9' }]);

    await steps.turnOn('ocr', ['documents:write']);
    expect((await handIn(id, 'Platform 10')).status).toBe(200);

    expect(await pluginTextsOf(id)).toEqual([{ plugin: 'ocr', text: 'Platform 10' }]);
  });
});

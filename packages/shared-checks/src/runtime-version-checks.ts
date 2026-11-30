// The runtime checks of a version's events: `version.created` for a new version and a restore,
// `version.text_saved` for another plugin's text, naming the version it was handed in for even
// when that is no longer the current one, and `version.text_read` (ADR 0121), which PaperStack
// sends by System once for each version whose words it read, a new one and a restored one alike,
// never for a picture it never reads, and only to a plugin that may see the document. The test
// environment's file text is set by the test; a real api reads it.
import { expect } from 'vitest';

import { pngFile, textFile, upload } from './files.js';
import type { RunningPlugin, RuntimeCheck } from './runtime-checks.js';
import { heardLine, textReadLine, textSavedLine } from './runtime-plugin.js';

/** How many times the plugin was handed event `event` about `subjectId`. */
export const triesOf = async (running: RunningPlugin, event: string, subjectId: string) =>
  (await running.log()).filter((line) => line === heardLine(event, subjectId)).length;

/**
 * The versions of `documentId` the plugin heard of, by where each came from: "first" for its first
 * version, "none" for an upload, or the id of the version it was restored from.
 */
async function versionsHeard(running: RunningPlugin, documentId: string) {
  const prefix = `Version ${documentId} `;
  const heard = (await running.log()).filter((line) => line.startsWith(prefix));
  return new Map(
    heard.map((line) => {
      const [versionId = '', from = ''] = line.slice(prefix.length).split(' ');
      return [from, versionId] as const;
    }),
  );
}

/** The `version.text_read` lines the plugin logged about `documentId`, oldest first. */
const textReadsOf = async (running: RunningPlugin, documentId: string) =>
  (await running.log()).filter((line) => line.startsWith(`Text read ${documentId} `));

/** The `version.text_saved` lines the plugin logged about `documentId`, oldest first. */
const textSavesOf = async (running: RunningPlugin, documentId: string) =>
  (await running.log()).filter((line) => line.startsWith(textSavedLine(documentId, '')));

export const versionChecks: readonly RuntimeCheck[] = [
  {
    name: 'hand a plugin version.text_saved when another plugin hands in new text, never for its own',
    run: async (running) => {
      const { person, otherPlugin } = running;
      const theirs = await upload(person, 'Their text.txt');
      const own = await upload(person, 'Text of its own.txt');
      const handIn = () =>
        otherPlugin.versions.setPluginText({
          path: { id: theirs.id, number: '1' },
          body: { text: 'Starbucks' },
        });
      await handIn();
      await running.settle();
      await handIn();
      await running.settle();

      expect(await triesOf(running, 'version.text_saved', theirs.id)).toBe(1);
      const { pluginTexts } = await person.documents.getText({ path: { id: own.id } });
      expect(pluginTexts.map(({ text }) => text)).toEqual(['Words of Text of its own.txt']);
      expect(await triesOf(running, 'version.text_saved', own.id)).toBe(0);
    },
  },
  {
    name: 'hand a plugin version.created for a new version uploaded, with its own versionId and no restoredFromVersionId, the versionId the document then answers',
    run: async (running) => {
      const { person } = running;
      const { id } = await upload(person, 'Versions upload.txt');
      await person.versions.add({ path: { id }, body: { file: textFile('Scan.txt') } });
      await running.settle();

      const heard = await versionsHeard(running, id);
      expect([...heard.keys()].toSorted()).toEqual(['first', 'none']);
      expect(heard.get('none')).not.toBe(heard.get('first'));
      expect(await triesOf(running, 'version.created', id)).toBe(1);
      const document = await person.documents.get({ path: { id } });
      expect(document).toMatchObject({ versionNumber: 2, versionId: heard.get('none') });
    },
  },
  {
    name: 'hand a plugin version.created for a restore, with the new versionId and restoredFromVersionId the version restored from',
    run: async (running) => {
      const { person } = running;
      const { id } = await upload(person, 'Versions restore.txt');
      await person.versions.add({ path: { id }, body: { file: textFile('Scan.txt') } });
      await person.versions.restore({ path: { id, number: '1' } });
      await person.versions.restore({ path: { id, number: '2' } });
      await running.settle();

      const heard = await versionsHeard(running, id);
      const [one = '', two = ''] = [heard.get('first'), heard.get('none')];
      expect([...heard.keys()].toSorted()).toEqual(['first', 'none', one, two].toSorted());
      expect(new Set(heard.values()).size).toBe(4);
    },
  },
  {
    name: 'hand a plugin version.text_read by System once for each version whose words PaperStack read',
    run: async (running) => {
      const { person } = running;
      const { id } = await upload(person, 'Versions read.txt');
      await running.textRead(id);
      await running.settle();
      await person.versions.add({ path: { id }, body: { file: textFile('Second.txt') } });
      await running.textRead(id);
      await running.settle();

      const heard = await versionsHeard(running, id);
      expect(await textReadsOf(running, id)).toEqual([
        textReadLine(id, heard.get('first') ?? ''),
        textReadLine(id, heard.get('none') ?? ''),
      ]);
    },
  },
  {
    name: 'hand a plugin version.text_read once for a restored version, naming the new version',
    run: async (running) => {
      const { person } = running;
      const { id } = await upload(person, 'Versions read restored.txt');
      await running.textRead(id);
      await person.versions.add({ path: { id }, body: { file: textFile('Second.txt') } });
      await running.textRead(id);
      await person.versions.restore({ path: { id, number: '1' } });
      await running.textRead(id);
      await running.settle();

      const heard = await versionsHeard(running, id);
      const first = heard.get('first') ?? '';
      expect(await textReadsOf(running, id)).toEqual([
        textReadLine(id, first),
        textReadLine(id, heard.get('none') ?? ''),
        textReadLine(id, heard.get(first) ?? ''),
      ]);
    },
  },
  {
    name: 'hand a plugin version.text_saved naming the version the text was handed in for, one no longer current',
    run: async (running) => {
      const { person, otherPlugin } = running;
      const { id } = await upload(person, 'Versions late text.txt');
      await person.versions.add({ path: { id }, body: { file: textFile('Second.txt') } });
      await otherPlugin.versions.setPluginText({
        path: { id, number: '1' },
        body: { text: 'INVOICE INV-2041' },
      });
      await running.settle();

      const heard = await versionsHeard(running, id);
      expect(await textSavesOf(running, id)).toEqual([textSavedLine(id, heard.get('first') ?? '')]);
      const current = await person.documents.getText({ path: { id } });
      expect(current.pluginTexts).toEqual([]);
    },
  },
  {
    name: 'never hand a plugin version.text_read for a PNG uploaded as a new version',
    run: async (running) => {
      const { person } = running;
      const { id } = await upload(person, 'Versions picture.txt');
      await running.textRead(id);
      await person.versions.add({ path: { id }, body: { file: pngFile('Scan.png') } });
      await running.settle();

      const heard = await versionsHeard(running, id);
      expect(await textReadsOf(running, id)).toEqual([textReadLine(id, heard.get('first') ?? '')]);
      const text = await person.documents.getText({ path: { id } });
      expect(text).toMatchObject({ versionNumber: 2, state: 'not_read_yet' });
    },
  },
  {
    name: 'never hand a plugin version.text_read for a PNG, whose words PaperStack never reads',
    run: async (running) => {
      const { person } = running;
      const picture = await person.documents.upload({ body: { file: pngFile('Picture.png') } });
      const words = await upload(person, 'Picture words.txt');
      await running.textRead(words.id);
      await running.settle();

      expect(await textReadsOf(running, picture.id)).toEqual([]);
      expect(await textReadsOf(running, words.id)).toHaveLength(1);
      const text = await person.documents.getText({ path: { id: picture.id } });
      expect(text.state).toBe('not_read_yet');
    },
  },
  {
    name: 'never hand a plugin version.text_read about a document it may not see',
    run: async (running) => {
      const { person } = running;
      const { id } = await upload(person, 'Hidden words.txt');
      await running.textRead(id);
      await running.settle();
      await person.access.setDocumentLimited({ path: { id }, body: { limited: true } });
      await person.versions.add({ path: { id }, body: { file: textFile('Hidden second.txt') } });
      await running.textRead(id);
      await running.settle();

      expect(await textReadsOf(running, id)).toHaveLength(1);
    },
  },
];

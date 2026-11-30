// What words a version has, as AI's one module for it answers (see `version-words.ts`), on the
// SDK's test environment: its file text read with words, read but empty, failed, not read yet, or
// never read as core doesn't read the type; OCR's plugin text there or not, another plugin's never
// looked at; and the text built to send, from the file name, the file text and OCR's plugin text.
import {
  definePlugin,
  type HandlerContext,
  type JsonValue,
} from '@octabyte-io/paperstack-plugin-sdk';
import {
  createTestEnvironment,
  type TestEnvironment,
} from '@octabyte-io/paperstack-plugin-sdk/testing';
import { describe, expect, it } from 'vitest';

import aiManifest from '../manifest.json' with { type: 'json' };
import { slow, upload, uploadPicture } from '../testing/ai.js';
import { wordsOf } from './version-words.js';

/** The answer of the module, for the current version of the document a call runs on. */
async function currentWords(ctx: HandlerContext, documentId: string): Promise<JsonValue> {
  const document = await ctx.api.documents.get({ path: { id: documentId } });
  const words = await wordsOf(ctx, { ...document, documentId });
  if (words === undefined) return null;
  const { fileText, ocrPluginText, sent } = words;
  return { fileText, ocrPluginText, sent: { text: sent.text, cut: sent.cut } };
}

/** A plugin with AI's name and scopes whose one call answers the module's words. */
const wordsPlugin = definePlugin({
  calls: {
    words: async (call, ctx) =>
      call.where === 'settings' ? null : currentWords(ctx, call.documentId),
  },
});

const manifest = {
  name: aiManifest.name,
  version: aiManifest.version,
  displayName: aiManifest.displayName,
  description: aiManifest.description,
  paperstack: aiManifest.paperstack,
  scopes: aiManifest.scopes,
  events: [],
  calls: [{ key: 'words', label: 'Words', kind: 'read' }],
};

/** The words plugin in a fresh organization. */
const startWords = () => createTestEnvironment({ plugin: wordsPlugin, manifest });

/** What the module answers for the current version of `documentId`. */
const wordsIn = (ps: TestEnvironment, documentId: string) =>
  ps.plugin.call('words', { documentId, as: ps.person }) as Promise<{
    fileText: string;
    ocrPluginText: string;
    sent: { text: string; cut: boolean };
  } | null>;

describe('A version’s words', slow, () => {
  it('has words once its file text is read with real words, sent with its file name', async () => {
    await using ps = await startWords();
    const id = await upload(ps, 'invoice-1042.pdf');
    ps.setText(id, '  INVOICE 1042\nAcme Corporation  ');

    const words = await wordsIn(ps, id);

    expect(words).toEqual({
      fileText: 'words',
      ocrPluginText: 'none',
      sent: {
        text: 'File name: invoice-1042.pdf\n\nFile text:\nINVOICE 1042\nAcme Corporation',
        cut: false,
      },
    });
  });

  it('has no words when its file text is read but only whitespace', async () => {
    await using ps = await startWords();
    const id = await upload(ps, 'blank.pdf');
    ps.setText(id, ' \n\t ');

    expect(await wordsIn(ps, id)).toMatchObject({ fileText: 'noWords', ocrPluginText: 'none' });
  });

  it('says when PaperStack couldn’t read its file text', async () => {
    await using ps = await startWords();
    const id = await upload(ps, 'broken.pdf');
    ps.failText(id);

    expect(await wordsIn(ps, id)).toMatchObject({ fileText: 'failed', ocrPluginText: 'none' });
  });

  it('says when its file text isn’t read yet', async () => {
    await using ps = await startWords();
    const id = await upload(ps, 'invoice-1042.pdf');

    expect(await wordsIn(ps, id)).toMatchObject({ fileText: 'notReadYet', ocrPluginText: 'none' });
  });

  it('says core never reads the file text of a picture', async () => {
    await using ps = await startWords();
    const id = await uploadPicture(ps, 'invoice-2041.jpg');

    expect(await wordsIn(ps, id)).toMatchObject({ fileText: 'neverRead', ocrPluginText: 'none' });
  });

  it.each([
    [
      'notReadYet',
      'a Word file',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ],
    ['notReadYet', 'an email', 'message/rfc822'],
    ['notReadYet', 'a web page', 'text/html'],
    ['notReadYet', 'a CSV', 'text/csv'],
    ['neverRead', 'a ZIP archive', 'application/zip'],
    ['neverRead', 'an audio file', 'audio/mpeg'],
  ])(
    'says %s for %s, as core reads only PDF, office, text, email and HTML',
    async (state, _, type) => {
      await using ps = await startWords();
      const file = new File(['file'], 'file', { type });
      const { id } = await ps.person.documents.upload({ body: { file } });

      expect(await wordsIn(ps, id)).toMatchObject({ fileText: state });
    },
  );

  it('says whether OCR handed in real words for it, sending them after the file text', async () => {
    await using ps = await startWords();
    const picture = await uploadPicture(ps, 'invoice-2041.jpg');
    ps.setPluginText(picture, 'ocr', 'INVOICE INV-2041');
    const scan = await upload(ps, 'scan.pdf');
    ps.setText(scan, 'Page 1');
    ps.setPluginText(scan, 'ocr', '   ');

    const pictureWords = await wordsIn(ps, picture);
    expect(pictureWords).toMatchObject({ fileText: 'neverRead', ocrPluginText: 'words' });
    expect(pictureWords?.sent.text).toBe(
      'File name: invoice-2041.jpg\n\nFile text:\nINVOICE INV-2041',
    );
    expect(await wordsIn(ps, scan)).toMatchObject({
      fileText: 'words',
      ocrPluginText: 'noWords',
      sent: { text: 'File name: scan.pdf\n\nFile text:\nPage 1' },
    });
  });

  it('never looks at another plugin’s text', async () => {
    await using ps = await startWords();
    const id = await uploadPicture(ps, 'invoice-2041.jpg');
    ps.setPluginText(id, 'word-count', 'INVOICE INV-2041');

    const words = await wordsIn(ps, id);

    expect(words).toMatchObject({ fileText: 'neverRead', ocrPluginText: 'none' });
    expect(words?.sent.text).not.toContain('INV-2041');
  });

  it('cuts a long file text at 20,000 characters, at the last whitespace, saying so', async () => {
    await using ps = await startWords();
    const id = await upload(ps, 'long.pdf');
    ps.setText(id, `${'a'.repeat(19_995)} bbbbbbbbbb end`);

    const words = await wordsIn(ps, id);

    expect(words?.sent.cut).toBe(true);
    expect(words?.sent.text).toContain(`${'a'.repeat(19_995)}\n\n[The text was cut here`);
    expect(words?.sent.text).not.toContain('bbb');
  });
});

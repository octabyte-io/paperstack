// The words OCR read, as the "OCR" section reads them: through its `api` prop, the person's own
// api-client (`documents.getText`, OCR's entry in `pluginTexts`), never through a plugin call. On
// the SDK's test environment with the real `tesseract` and `vipsthumbnail`.
import { receiptPicture } from '@paperstack/config/test-files';
import { sectionProps } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { describe, expect, it } from 'vitest';

import { slow, startOcr, upload } from '../testing/ocr.js';
import { expectTesseract } from '../testing/tesseract.js';

await expectTesseract();

/** The section's document snapshot of document `id`, a JPG. */
const snapshot = (id: string) => ({
  id,
  title: 'receipt',
  extension: 'image',
  folderId: null,
  tagIds: [],
});

describe('the words OCR read, through the section’s api', slow, () => {
  it('hold “Starbucks” for a read receipt', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await receiptPicture('jpg'), 'receipt.jpg', 'image/jpeg');
    await ps.settle();
    const { api } = sectionProps({ env: ps, role: 'viewer', document: snapshot(id) });

    const { pluginTexts } = await api.documents.getText({ path: { id } });

    expect(pluginTexts.find(({ plugin }) => plugin === 'ocr')?.text).toContain('Starbucks');
  });

  it('answer not found for a document the person can’t see, as the status does', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await receiptPicture('jpg'), 'receipt.jpg', 'image/jpeg');
    await ps.settle();
    await ps.person.access.setDocumentLimited({ path: { id }, body: { limited: true } });
    const { api } = sectionProps({ env: ps, role: 'member', document: snapshot(id) });

    await expect(api.documents.getText({ path: { id } })).rejects.toMatchObject({
      status: 404,
      code: 'document_not_found',
    });
  });
});

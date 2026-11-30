import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DocumentFacts } from '@/components/documents/document-facts';
import type { Document } from '@/document-list';

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };

const contract: Document = {
  id: 'd1',
  title: 'Lease',
  fileName: 'lease.pdf',
  description: '',
  mimeType: 'application/pdf',
  sizeBytes: 2048,
  versionNumber: 1,
  versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  thumbnailUrl: null,
  thumbnailPending: false,
  level: 'delete',
  limited: false,
  pluginsCanSee: true,
  createdAt: '2026-10-09T16:21:00.000Z',
  createdBy: sara,
  updatedAt: '2026-10-09T16:21:00.000Z',
  updatedBy: sara,
  tags: [],
  folder: null,
  values: [],
};

/** The text of the details panel's "Uploaded by" line, and its markup. */
function uploadedBy(document: Document) {
  const html = renderToStaticMarkup(
    <DocumentFacts document={document} canEdit={false} onSaved={() => undefined} />,
  );
  const line = /<dt[^>]*>Uploaded by<\/dt><dd[^>]*>(.*?)<\/dd>/s.exec(html)?.[1] ?? '';
  return {
    line,
    text: line
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  };
}

describe("the details panel's Uploaded by line", () => {
  it('shows the uploader with their initials circle', () => {
    const { line, text } = uploadedBy(contract);

    expect(text).toBe('SH Sara Hill');
    expect(line).not.toContain('grayscale');
  });

  it('greys a deactivated uploader and says "Deactivated" after their name', () => {
    const { line, text } = uploadedBy({ ...contract, createdBy: { ...sara, deactivated: true } });

    expect(text).toBe('SH Sara Hill · Deactivated');
    expect(line).toContain('grayscale');
  });
});

import { describe, expect, it } from 'vitest';
import {
  downloadAddress,
  downloadButtonText,
  downloadLabel,
  fileDownload,
} from './document-download';

describe('the download address of a document', () => {
  it('is the api’s download endpoint for the document id', () => {
    expect(downloadAddress('0f8fad5b-d9cb-469f-a165-70867728950e')).toBe(
      '/api/v1/documents/0f8fad5b-d9cb-469f-a165-70867728950e/download',
    );
  });

  it('keeps an odd id inside its own path segment', () => {
    expect(downloadAddress('a/b?c#d')).toBe('/api/v1/documents/a%2Fb%3Fc%23d/download');
  });
});

describe('the accessible label of a download control', () => {
  it('names the file being downloaded', () => {
    expect(downloadLabel('Invoice 1042.pdf')).toBe('Download Invoice 1042.pdf');
    expect(downloadLabel('Résumé – 東京 📄.pdf')).toBe('Download Résumé – 東京 📄.pdf');
  });
});

describe('the text of the details panel’s download button', () => {
  it('says Download with the file’s size', () => {
    expect(downloadButtonText(1_258_291)).toBe('Download · 1.2 MB');
    expect(downloadButtonText(512)).toBe('Download · 512 B');
  });
});

describe('the download of the file a document shows', () => {
  const invoice = { id: 'd1', title: 'Invoice 1042' };

  it('is the current version’s, named by the title', () => {
    expect(fileDownload(invoice)).toEqual({
      href: '/api/v1/documents/d1/download',
      label: 'Download Invoice 1042',
    });
  });

  it('is an older version’s, named by its number', () => {
    expect(fileDownload(invoice, { number: 2 })).toEqual({
      href: '/api/v1/documents/d1/versions/2/download',
      label: 'Download version 2',
    });
  });
});

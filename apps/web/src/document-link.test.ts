import { describe, expect, it } from 'vitest';
import {
  documentPageLink,
  linkAddress,
  linkedDocumentId,
  linkedVersion,
  linksPreview,
  panelAddress,
  readAddressLink,
  showPanelAddress,
  showsPreview,
  showViewerAddress,
  viewerAddress,
} from './document-link';

const invoice = '0199a3b2-7c1e-7f00-8a00-000000000042';
const contract = '0199a3b2-7c1e-7f00-8a00-000000000007';

describe('the document a Documents address links to', () => {
  it('is the id in the `document` query', () => {
    expect(linkedDocumentId({ document: invoice })).toBe(invoice);
  });

  it('is none without the query', () => {
    expect(linkedDocumentId({})).toBeUndefined();
    expect(linkedDocumentId({ welcome: '1' })).toBeUndefined();
  });

  it('is the first one when the query repeats', () => {
    expect(linkedDocumentId({ document: [contract, invoice] })).toBe(contract);
  });
});

describe('the address while a details panel is open', () => {
  it('is the Documents list with the document’s id in the query', () => {
    expect(panelAddress('/', invoice)).toBe(`/?document=${invoice}`);
  });

  it('swaps the id when switching to another document', () => {
    expect(panelAddress(`/?document=${invoice}`, contract)).toBe(`/?document=${contract}`);
  });

  it('is the plain Documents address once closed', () => {
    expect(panelAddress(`/?document=${invoice}`, undefined)).toBe('/');
  });

  it('keeps the rest of the query and works from a full address', () => {
    expect(panelAddress(`https://docs.acme.com/?document=${invoice}&tag=a`, undefined)).toBe(
      '/?tag=a',
    );
    expect(panelAddress('https://docs.acme.com/?tag=a', invoice)).toBe(
      `/?tag=a&document=${invoice}`,
    );
  });

  it('keeps an odd id inside the query', () => {
    expect(panelAddress('/', 'a&b=c#d')).toBe('/?document=a%26b%3Dc%23d');
  });
});

/** A stand-in for the browser's address bar that records every change. */
function fakeAddressBar(href: string) {
  const location = { href };
  const changes: { how: 'push' | 'replace'; url: string }[] = [];
  const move = (how: 'push' | 'replace') => (_state: unknown, _unused: string, url?: string) => {
    changes.push({ how, url: url ?? '' });
    location.href = new URL(url ?? '', location.href).href;
  };
  return {
    bar: { location, history: { pushState: move('push'), replaceState: move('replace') } },
    changes,
  };
}

describe('showing the open panel in the address bar', () => {
  it('replaces the address in place on opening and switching, adding no history entries', () => {
    const { bar, changes } = fakeAddressBar('https://docs.acme.com/');

    showPanelAddress(bar, invoice);
    showPanelAddress(bar, contract);

    expect(changes).toEqual([
      { how: 'replace', url: `/?document=${invoice}` },
      { how: 'replace', url: `/?document=${contract}` },
    ]);
    expect(bar.location.href).toBe(`https://docs.acme.com/?document=${contract}`);
  });

  it('clears the query on close, so Back leaves Documents', () => {
    const { bar, changes } = fakeAddressBar(`https://docs.acme.com/?document=${invoice}`);

    showPanelAddress(bar, undefined);

    expect(changes).toEqual([{ how: 'replace', url: '/' }]);
    expect(bar.location.href).toBe('https://docs.acme.com/');
  });
});

describe('the link Copy link puts on the clipboard', () => {
  it('is the full address of the document page, whatever page it is copied from', () => {
    expect(documentPageLink('https://docs.acme.com/', invoice)).toBe(
      `https://docs.acme.com/documents/${invoice}`,
    );
    expect(documentPageLink(`https://docs.acme.com/?document=${contract}`, invoice)).toBe(
      `https://docs.acme.com/documents/${invoice}`,
    );
  });
});

describe('whether a Documents address opens the preview', () => {
  it('does with `preview` in the query, with or without a value', () => {
    expect(linksPreview({ document: invoice, preview: '' })).toBe(true);
    expect(linksPreview({ document: invoice, preview: ['', ''] })).toBe(true);
    expect(showsPreview(`https://docs.acme.com/?document=${invoice}&preview`)).toBe(true);
  });

  it('does not without it', () => {
    expect(linksPreview({ document: invoice })).toBe(false);
    expect(showsPreview(`https://docs.acme.com/?document=${invoice}`)).toBe(false);
  });
});

describe('the older version a preview address shows', () => {
  it('is the number `preview` carries, as written', () => {
    expect(linkedVersion({ document: invoice, preview: '2' })).toBe('2');
    expect(linkedVersion({ document: invoice, preview: ['7', '2'] })).toBe('7');
    expect(linkedVersion({ document: invoice, preview: 'abc' })).toBe('abc');
  });

  it('is none for a bare `preview` (the current version) or no preview at all', () => {
    expect(linkedVersion({ document: invoice, preview: '' })).toBeUndefined();
    expect(linkedVersion({ document: invoice })).toBeUndefined();
  });
});

describe('the address while the viewer is open', () => {
  it('stacks a bare `preview` on the details link', () => {
    expect(viewerAddress('/', invoice)).toBe(`/?document=${invoice}&preview`);
    expect(viewerAddress(`/?document=${contract}`, invoice)).toBe(`/?document=${invoice}&preview`);
  });

  it('keeps the folder and the filters, and never doubles `preview`', () => {
    expect(viewerAddress(`https://docs.acme.com/folders/f1?tag=a&field=x%3Ais%3A1`, invoice)).toBe(
      `/folders/f1?tag=a&field=x%3Ais%3A1&document=${invoice}&preview`,
    );
    expect(viewerAddress(`/?preview&tag=a&document=${invoice}`, invoice)).toBe(
      `/?tag=a&document=${invoice}&preview`,
    );
  });

  it('carries an older version’s number in `preview`', () => {
    expect(viewerAddress(`/?tag=a&preview`, invoice, 2)).toBe(
      `/?tag=a&document=${invoice}&preview=2`,
    );
    expect(viewerAddress(`/?document=${invoice}&preview=2`, invoice)).toBe(
      `/?document=${invoice}&preview`,
    );
  });

  it('leaves the details link once the viewer closes', () => {
    expect(panelAddress(`/?tag=a&document=${invoice}&preview`, invoice)).toBe(
      `/?tag=a&document=${invoice}`,
    );
    expect(panelAddress(`/?document=${invoice}&preview`, undefined)).toBe('/');
    expect(panelAddress(`/?document=${invoice}&preview=2`, invoice)).toBe(`/?document=${invoice}`);
  });
});

describe('showing the open viewer in the address bar', () => {
  it('adds a history step, so Back closes it', () => {
    const { bar, changes } = fakeAddressBar(`https://docs.acme.com/?tag=a&document=${invoice}`);

    showViewerAddress(bar, invoice);

    expect(changes).toEqual([{ how: 'push', url: `/?tag=a&document=${invoice}&preview` }]);
  });

  it('names an older version in the step it adds', () => {
    const { bar, changes } = fakeAddressBar(`https://docs.acme.com/?document=${invoice}`);

    showViewerAddress(bar, invoice, 1);

    expect(changes).toEqual([{ how: 'push', url: `/?document=${invoice}&preview=1` }]);
  });
});

describe('the address a link opens again, such as after sign-in', () => {
  it('opens the viewer when the link does, at its older version', () => {
    const link = readAddressLink({ q: 'tax', document: invoice, preview: '2' });

    expect(linkAddress('/search?q=tax', link)).toBe(`/search?q=tax&document=${invoice}&preview=2`);
  });

  it('opens only the details panel for a link without `preview`', () => {
    const link = readAddressLink({ document: invoice });

    expect(linkAddress('/folders/f1?tag=a', link)).toBe(`/folders/f1?tag=a&document=${invoice}`);
  });

  it('opens nothing for an address without a link, even with `preview`', () => {
    const link = readAddressLink({ preview: '' });

    expect(link.preview).toBe(false);
    expect(linkAddress('/?tag=a', link)).toBe('/?tag=a');
  });
});

import { describe, expect, it } from 'vitest';
import { csvCell, csvFile, nameArchive, type NamedPicture, textNameEnd } from './archive-names.js';

// The name rule of the export archive alone (ADR 0131), with small pictures made by hand. Every
// expected name is written out here, worked out from the rule, never from the code.

const asOf = new Date('2026-11-07T09:12:00Z');
const top = 'PaperStack export - Box - 2026-11-07';

let ids = 0;
/** A document in `folderId` with one version per file name, oldest first. */
function document(title: string, folderId: string | null, ...fileNames: string[]) {
  return {
    title,
    folderId,
    versions: (fileNames.length === 0 ? ['scan.pdf'] : fileNames).map((fileName, index) => ({
      id: `version-${String((ids += 1))}`,
      number: index + 1,
      fileName,
      texts: [] as { plugin: string | null }[],
    })),
  };
}

/** `named` with the file text and `plugin`'s text on every version of every document. */
const withTexts = (named: NamedPicture, plugin = 'ocr'): NamedPicture => ({
  ...named,
  documents: named.documents.map((each) => ({
    ...each,
    versions: each.versions.map((version) => ({
      ...version,
      texts: [{ plugin: null }, { plugin }],
    })),
  })),
});

/** Each text file's path inside `text/`, in the order the documents and their versions come. */
const textsOf = (named: NamedPicture) => {
  const names = nameArchive(named);
  return named.documents.flatMap(({ versions }) =>
    versions.flatMap(({ id, texts }) =>
      texts.map((text) => `${names.files.get(id) ?? '?'}${textNameEnd(text)}`),
    ),
  );
};

const picture = (parts: Partial<NamedPicture>): NamedPicture => ({
  asOf,
  name: 'Box',
  folders: [],
  documents: [],
  ...parts,
});

/** Each file's path inside `files/`, in the order the documents and their versions come. */
const filesOf = (named: NamedPicture) => {
  const names = nameArchive(named);
  return named.documents.flatMap(({ versions }) =>
    versions.map(({ id }) => names.files.get(id) ?? '?'),
  );
};

const a = (count: number) => 'a'.repeat(count);

describe('the name rule of an export', () => {
  it.each([
    ['a reserved name', 'CON', '_CON.pdf'],
    ['a reserved name in other case, before a dot', 'com1.draft', '_com1.draft.pdf'],
    ['characters Windows refuses', 'a:b?', 'a-b-.pdf'],
    ['a trailing dot', 'Report.', 'Report.pdf'],
    ['a trailing space', 'Report ', 'Report.pdf'],
    ['a control character', 'Tab\there', 'Tab-here.pdf'],
    ['nothing left', ' . ', '_.pdf'],
    ['a 150-character title, cut to 100 with the extension kept', a(150), `${a(96)}.pdf`],
    ['an emoji that would cross the 100th character', `${a(95)}😀 and more`, `${a(95)}.pdf`],
    ['an emoji of two code points at the edge, never half kept', `${a(93)}👍🏽 more`, `${a(93)}.pdf`],
    ['a title written in decomposed letters', 'Café', 'Café.pdf'],
  ])('cleans %s', (_, title, inZip) => {
    expect(filesOf(picture({ documents: [document(title, null)] }))).toEqual([inZip]);
  });

  it('cleans folder names the same way, and keeps a version’s own cleaned extension', () => {
    const named = picture({
      folders: [
        { id: 'aux', parentId: null, name: 'aux' },
        { id: 'odd', parentId: 'aux', name: 'Q3: what? ' },
      ],
      documents: [document('Notes', 'odd', 'notes.TXT ', 'notes', 'notes.')],
    });

    expect(nameArchive(named).folders).toEqual(
      new Map([
        ['aux', '_aux'],
        ['odd', '_aux/Q3- what-'],
      ]),
    );
    expect(filesOf(named)).toEqual([
      '_aux/Q3- what-/Notes (version 1).TXT',
      '_aux/Q3- what-/Notes (version 2)',
      '_aux/Q3- what-/Notes',
    ]);
  });

  it('numbers names that clash ignoring case, oldest document first, folders before documents', () => {
    const named = picture({
      folders: [
        { id: 'one', parentId: null, name: 'a:b' },
        { id: 'two', parentId: null, name: 'a?b' },
      ],
      documents: [
        document('Invoice', null),
        document('invoice', null),
        document('INVOICE', null, 'invoice.docx'),
        document('A-B', null, 'no extension'),
      ],
    });

    expect(nameArchive(named).folders).toEqual(
      new Map([
        ['one', 'a-b'],
        ['two', 'a-b (2)'],
      ]),
    );
    expect(filesOf(named)).toEqual(['Invoice.pdf', 'invoice (2).pdf', 'INVOICE.docx', 'A-B (3)']);
  });

  it('keeps a document’s versions together under one number, clear of the (version N) names', () => {
    const named = picture({
      documents: [
        document('Report', null, 'r1.pdf', 'r2.pdf'),
        document('Report', null, 'r1.pdf', 'r2.pdf'),
        document('Report (version 1)', null),
      ],
    });

    expect(filesOf(named)).toEqual([
      'Report (version 1).pdf',
      'Report.pdf',
      'Report (2) (version 1).pdf',
      'Report (2).pdf',
      'Report (version 1) (2).pdf',
    ]);
  });

  it('numbers a cut name that clashes, keeping it within 100 characters', () => {
    const named = picture({
      documents: [document(`${a(120)}x`, null), document(`${a(120)}y`, null)],
    });

    expect(filesOf(named)).toEqual([`${a(96)}.pdf`, `${a(92)} (2).pdf`]);
  });

  it('shortens the deepest names first to keep a path under 200 characters', () => {
    const long = (letter: string) => letter.repeat(90);
    const named = picture({
      folders: [
        { id: 'f1', parentId: null, name: long('b') },
        { id: 'f2', parentId: 'f1', name: long('c') },
        { id: 'f3', parentId: 'f2', name: long('d') },
      ],
      documents: [document('A document title', 'f3')],
    });
    const names = nameArchive(named);
    const [file] = filesOf(named);

    // `top/files/` is 42 characters; the top folder keeps its whole name, the deeper ones give way.
    expect(names.folders.get('f1')).toBe(long('b'));
    expect(file).toBe(`${long('b')}/${'c'.repeat(50)}/ddddd/A doc.pdf`);
    expect(`${names.top}/files/${file ?? ''}`.length).toBe(200);
  });

  it('makes room for a version’s text files, named after its file, within 100 and 200 characters', () => {
    const long = (letter: string) => letter.repeat(90);
    const deep = withTexts(
      picture({
        folders: [
          { id: 'f1', parentId: null, name: long('b') },
          { id: 'f2', parentId: 'f1', name: long('c') },
        ],
        documents: [document('A document title', 'f2')],
      }),
      'a-plugin-with-a-name-of-forty-characters',
    );
    const names = nameArchive(deep);
    const [file] = filesOf(deep);

    // `A doc.pdf - a-plugin-…-characters.txt` is 56 characters, the shortest the title may get.
    expect(textsOf(deep)).toEqual([
      `${file ?? ''} - file text.txt`,
      `${file ?? ''} - a-plugin-with-a-name-of-forty-characters.txt`,
    ]);
    expect(file).toBe(`${long('b')}/${'c'.repeat(9)}/A doc.pdf`);
    for (const text of textsOf(deep)) {
      expect(`${names.top}/text/${text}`.length).toBeLessThanOrEqual(200);
    }

    const titled = withTexts(picture({ documents: [document(a(150), null, 'a.pdf', 'b.pdf')] }));
    expect(textsOf(titled)).toEqual([
      `${a(68)} (version 1).pdf - file text.txt`,
      `${a(68)} (version 1).pdf - ocr.txt`,
      `${a(68)}.pdf - file text.txt`,
      `${a(68)}.pdf - ocr.txt`,
    ]);
  });

  it('numbers a document whose text file would take the name of a folder beside it', () => {
    const named = withTexts(
      picture({
        folders: [{ id: 'f', parentId: null, name: 'Report.pdf - ocr.txt' }],
        documents: [document('Report', null)],
      }),
    );

    expect(textsOf(named)).toEqual(['Report (2).pdf - file text.txt', 'Report (2).pdf - ocr.txt']);
  });

  it('keeps every path of a folder 20 levels deep under 200 characters', () => {
    const folders = Array.from({ length: 20 }, (_, level) => ({
      id: `level-${String(level)}`,
      parentId: level === 0 ? null : `level-${String(level - 1)}`,
      name: `A folder with a rather long name ${String(level)}`,
    }));
    const named = picture({
      name: `An organization with a long name, ${a(80)}`,
      folders,
      documents: [
        document('A document with a long title', 'level-19', ...Array<string>(12).fill('f.pdf')),
      ],
    });
    const names = nameArchive(named);

    for (const path of [...names.folders.values(), ...filesOf(named)]) {
      expect(`${names.top}/files/${path}`.length).toBeLessThanOrEqual(200);
    }
    expect(filesOf(named).at(0)).toMatch(/ \(version 1\)\.pdf$/u);
    expect(names.top).toMatch(/^PaperStack export - An org.* - 2026-11-07$/u);
  });

  it('names the top folder after what is exported and the day, within 100 characters', () => {
    expect(nameArchive(picture({})).top).toBe(top);
    expect(nameArchive(picture({ name: `Q3: ${a(120)}` })).top).toBe(
      `PaperStack export - Q3- ${a(63)} - 2026-11-07`,
    );
  });

  it('lists every folder and document whose name in the ZIP differs from its own', () => {
    const named = picture({
      folders: [
        { id: 'clients', parentId: null, name: 'Clients' },
        { id: 'odd', parentId: 'clients', name: 'Q3?' },
      ],
      documents: [
        document('Invoice', 'clients'),
        document('invoice', 'clients', 'a.pdf', 'b.pdf'),
        document('CON', 'odd'),
        document(a(150), null),
        document('Café', null),
      ],
    });

    expect(nameArchive(named).changed).toEqual([
      { kind: 'folder', original: 'Q3?', name: 'Q3-', folder: 'Clients' },
      { kind: 'document', original: 'invoice', name: 'invoice (2).pdf', folder: 'Clients' },
      { kind: 'document', original: 'CON', name: '_CON.pdf', folder: 'Clients/Q3-' },
      { kind: 'document', original: a(150), name: `${a(96)}.pdf`, folder: '' },
    ]);
  });

  it('gives the same names to the same picture every time', () => {
    const named = picture({
      folders: [{ id: 'f', parentId: null, name: 'Same' }],
      documents: [document('Same', 'f'), document('same', 'f'), document('Same', null)],
    });

    expect(nameArchive(named)).toEqual(nameArchive(structuredClone(named)));
  });
});

describe('the cell rule of an export’s CSV files', () => {
  it.each([
    ['plain text', 'Invoice', '"Invoice"'],
    ['an empty cell', '', '""'],
    ['a formula', '=SUM(A1:A2)', `"'=SUM(A1:A2)"`],
    ['a plus', '+1', `"'+1"`],
    ['a minus', '-1', `"'-1"`],
    ['an at sign', '@cmd', `"'@cmd"`],
    ['a tab first', '\tx', `"'\tx"`],
    ['a carriage return first', '\rx', `"'\rx"`],
    ['an equals sign later on', 'a=b', '"a=b"'],
    ['a quote', 'say "hi"', '"say ""hi"""'],
    ['a guarded quote', '="x"', `"'=""x"""`],
    ['accents', 'Café Zürich', '"Café Zürich"'],
  ])('writes %s', (_, value, written) => {
    expect(csvCell(value)).toBe(written);
  });

  it('writes a whole file with a byte order mark, CRLF line ends and every cell quoted', () => {
    expect(
      csvFile([
        ['Title', 'Folder'],
        ['=1', 'a\nb'],
      ]),
    ).toBe(`\uFEFF"Title","Folder"\r\n"'=1","a\nb"\r\n`);
  });
});

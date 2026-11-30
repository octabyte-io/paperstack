import { Buffer } from 'node:buffer';
import { TextDecoder } from 'node:util';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  accentedText,
  hugeHeaderPng,
  invoicePdf,
  largeTextFile,
  letterPdf,
  lockedPdf,
  manyWordsText,
  permissionsOnlyPdf,
  memoryHungryPng,
  plainZip,
  quotedCsv,
  realPdf,
  realProgram,
  scannedPdf,
  solidJpg,
  solidPng,
  solidWebp,
  textFile,
  textPdf,
  twoPagePdf,
  untidyPdf,
  untidyText,
  windowsText,
  wordFile,
  wordFileDeclaringHugeSize,
  wordFileWithManyEntries,
  wordFileWithRevisions,
} from './test-files.js';

describe('realPdf', () => {
  it('starts with a PDF signature and is exactly the size asked', () => {
    for (const size of [16, 3072, 1024 * 1024 + 7]) {
      const pdf = realPdf(size);
      expect(pdf.subarray(0, 8).toString('latin1')).toBe('%PDF-1.7');
      expect(pdf.length).toBe(size);
    }
  });

  it('gives different bytes each time, so two uploads are never the same file', () => {
    expect(realPdf(1024).equals(realPdf(1024))).toBe(false);
  });

  it('refuses a size too small to hold the PDF start', () => {
    expect(() => realPdf(4)).toThrow(/at least/);
  });
});

describe('twoPagePdf', () => {
  const pdf = twoPagePdf().toString('latin1');

  it('is a small PDF of two A4 pages', () => {
    expect(pdf.startsWith('%PDF-1.7\n')).toBe(true);
    expect(pdf.length).toBeLessThan(1024);
    expect(pdf).toContain('/Count 2');
    expect(pdf.match(/\/MediaBox \[0 0 595 842\]/g)).toHaveLength(2);
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
  });

  it('points its cross-reference table at each of its objects', () => {
    const table = /xref\n0 (\d+)\n0{10} 65535 f \n((?:\d{10} 00000 n \n)+)/.exec(pdf);
    const offsets = (table?.[2] ?? '')
      .trim()
      .split('\n')
      .map((line) => Number(line.slice(0, 10)));
    expect(offsets).toHaveLength(Number(table?.[1]) - 1);
    offsets.forEach((offset, index) => {
      expect(pdf.slice(offset).startsWith(`${String(index + 1)} 0 obj`)).toBe(true);
    });
    const start = Number(/startxref\n(\d+)\n/.exec(pdf)?.[1]);
    expect(pdf.slice(start).startsWith('xref')).toBe(true);
  });
});

describe('letterPdf', () => {
  it('writes its lines on one page, padded to exactly the size asked, the same bytes every time', () => {
    for (const size of [2000, 38_000, 512_000]) {
      const pdf = letterPdf(['Northwind Dental', 'Lease 2026'], size);
      const text = pdf.toString('latin1');
      expect(pdf.length).toBe(size);
      expect(text.startsWith('%PDF-1.7\n')).toBe(true);
      expect(text).toContain('(Northwind Dental)');
      expect(text).toContain('/Count 1');
      const start = Number(/startxref\n(\d+)\n/.exec(text)?.[1]);
      expect(text.slice(start).startsWith('xref')).toBe(true);
      expect(letterPdf(['Northwind Dental', 'Lease 2026'], size).equals(pdf)).toBe(true);
    }
  });
});

describe('the sample PDFs for file text', () => {
  it('are PDFs whose words are written in their pages, in plain sight when not locked', () => {
    for (const { pdf, words } of [
      {
        pdf: textPdf(),
        words: ['(Quarterly report for the year 2026)', '(Signed by the harbourmaster)'],
      },
      { pdf: untidyPdf(), words: ['(The termi-)', '(nation clause of this \\256le)'] },
      {
        pdf: invoicePdf(),
        words: ['(Northwind Supplies)', '(Invoice INV-2041)', '(Total: 4,250.00)'],
      },
    ]) {
      const text = pdf.toString('latin1');
      expect(text.startsWith('%PDF-1.7\n')).toBe(true);
      for (const word of words) expect(text).toContain(word);
      expect(text).not.toContain('/Encrypt');
    }
  });

  it('puts page 2 of the text PDF on a page of its own', () => {
    expect(textPdf().toString('latin1')).toContain('/Count 2');
  });

  it('draws only a shape in the scanned PDF, no text', () => {
    const text = scannedPdf().toString('latin1');
    expect(text).toContain(' re f');
    expect(text).not.toContain('BT ');
  });

  it('locks the locked and permissions-only PDFs with AES-256, hiding their words', () => {
    for (const { pdf, word } of [
      { pdf: lockedPdf(), word: 'lighthouse' },
      { pdf: permissionsOnlyPdf(), word: 'windmill' },
    ]) {
      const text = pdf.toString('latin1');
      expect(text).toMatch(/\/Encrypt \d+ 0 R/);
      expect(text).toContain('/V 5 /R 6');
      expect(text).toContain('/CFM /AESV3');
      expect(text).not.toContain(word);
    }
  });

  it('forbids copying text in the permissions-only PDF', () => {
    const permissions = Number(/\/P (-?\d+)/.exec(permissionsOnlyPdf().toString('latin1'))?.[1]);
    expect(permissions & 16).toBe(0);
  });
});

describe('realProgram', () => {
  it('starts with a Windows program signature and is exactly the size asked', () => {
    for (const size of [2, 4096, 1024 * 1024 + 1]) {
      const program = realProgram(size);
      expect(program.subarray(0, 2).toString('latin1')).toBe('MZ');
      expect(program.length).toBe(size);
    }
  });

  it('refuses a size too small to hold the program start', () => {
    expect(() => realProgram(1)).toThrow(/at least/);
  });
});

describe('hugeHeaderPng', () => {
  it('is a small PNG whose header claims 20,000 x 20,000 pixels', async () => {
    const png = await hugeHeaderPng();

    expect(png.length).toBeLessThan(1024);
    // Sharp refuses to read so many pixels unless told to.
    expect(await sharp(png, { limitInputPixels: false }).metadata()).toMatchObject({
      format: 'png',
      width: 20_000,
      height: 20_000,
    });
  });
});

describe('memoryHungryPng', () => {
  // Compressing its 760 MB of pixels takes a few seconds on a busy computer.
  it('is a small interlaced 16-bit PNG of 9,000 x 11,000 pixels', { timeout: 30_000 }, async () => {
    const png = memoryHungryPng();

    expect(png.length).toBeLessThan(4 * 1024 * 1024);
    expect(await sharp(png).metadata()).toMatchObject({
      format: 'png',
      width: 9_000,
      height: 11_000,
      depth: 'ushort',
      channels: 4,
      isProgressive: true,
    });
  });
});

describe('largeTextFile', () => {
  it('starts with the short TXT sample and is exactly the size asked', () => {
    const file = largeTextFile(200 * 1024);

    expect(file.length).toBe(200 * 1024);
    expect(file.subarray(0, textFile('txt').length).equals(textFile('txt'))).toBe(true);
  });

  it('refuses a size too small to hold the sample', () => {
    expect(() => largeTextFile(4)).toThrow(/at least/);
  });
});

describe('solidPng', () => {
  it('is a PNG of the size asked, all one colour', async () => {
    const png = await solidPng(30, 20, '#00ff00');

    expect(await sharp(png).metadata()).toMatchObject({ format: 'png', width: 30, height: 20 });
    const { channels } = await sharp(png).stats();
    expect(channels.map(({ min, max }) => [min, max])).toEqual([
      [0, 0],
      [255, 255],
      [0, 0],
    ]);
  });
});

describe.each([
  ['solidJpg', solidJpg, 'jpeg'],
  ['solidWebp', solidWebp, 'webp'],
])('%s', (_name, make, format) => {
  it('is a small picture of the size asked, in its own format', async () => {
    const picture = await make(30, 20, '#00ff00');

    expect(picture.length).toBeLessThan(1024);
    expect(await sharp(picture).metadata()).toMatchObject({ format, width: 30, height: 20 });
  });
});

describe('accentedText', () => {
  it('is UTF-8 text with accented letters, each written with two bytes', () => {
    const text = accentedText();

    expect(text.toString('utf8')).toMatch(/[éèüçñ]/u);
    expect(text.length).toBeGreaterThan(text.toString('utf8').length);
    expect(Buffer.from(text.toString('utf8'), 'utf8').equals(text)).toBe(true);
  });
});

describe('plainZip', () => {
  it('starts with a zip signature and ends with its directory', () => {
    const zip = plainZip();

    expect(zip.subarray(0, 4).toString('latin1')).toBe('PK\x03\x04');
    expect(zip.includes(Buffer.from('PK\x05\x06', 'latin1'))).toBe(true);
  });
});

describe('the file text samples', () => {
  it('writes the Windows text with one byte per accented letter, so it is not UTF-8', () => {
    const file = windowsText();
    expect(file.includes(Buffer.from([0x43, 0x61, 0x66, 0xe9]))).toBe(true);
    expect(() => new TextDecoder('utf-8', { fatal: true }).decode(file)).toThrow();
  });

  it('quotes the CSV cell holding a comma', () => {
    expect(quotedCsv().toString()).toContain('"Acme, Inc."');
  });

  it('hides a ligature and a control character in the untidy text', () => {
    const text = untidyText().toString();
    expect(text).toContain('ﬁ');
    expect(text).toContain('\u0007');
  });

  it('writes the asked number of different words', () => {
    const words = manyWordsText(1000).toString().trim().split(' ');
    expect(words).toHaveLength(1000);
    expect(new Set(words).size).toBe(1000);
    expect(words[1]).toBe('aaaaaaab');
  });
});

describe('the Word samples', () => {
  /** @param {Buffer} zip the number of entries its directory's end records */
  const entryCount = (zip) =>
    zip.readUInt16LE(zip.lastIndexOf('PK\x05\x06', undefined, 'latin1') + 10);

  it('builds each as a zip, its parts list first and stored as it is', () => {
    for (const zip of [wordFile(), wordFileWithRevisions(), wordFileDeclaringHugeSize()]) {
      expect(zip.subarray(0, 4).toString('latin1')).toBe('PK\x03\x04');
      expect(zip.subarray(30, 49).toString('latin1')).toBe('[Content_Types].xml');
      expect(zip.includes('wordprocessingml.document.main+xml')).toBe(true);
    }
  });

  it('compresses some parts, so their words are not in the bytes as they are', () => {
    expect(wordFile().includes('marigold')).toBe(false);
    expect(wordFile().includes('quartz')).toBe(true);
  });

  it('holds the asked number of entries', () => {
    expect(entryCount(wordFileWithManyEntries(50))).toBe(50);
    expect(entryCount(wordFile())).toBe(7);
  });
});

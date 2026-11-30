/**
 * Reading just enough of a Compound File container (the box old Office files, Outlook messages and
 * Windows installers come in) to tell which of them it is, by the parts listed in its directory.
 */

const entrySize = 128;
/** A sector number at or above this ends a chain or marks a sector that isn't one of the file's. */
const lastSector = 0xfffffffa;
/** How many entries the header lists of where the table of sector chains lies. */
const headerTableSectors = 109;

/** The part each old Office type always holds, by the type's extension. */
const telltaleParts: readonly [extension: string, holds: (name: string) => boolean][] = [
  ['doc', (name) => name === 'WordDocument'],
  ['xls', (name) => name === 'Workbook' || name === 'Book'],
  ['ppt', (name) => name === 'PowerPoint Document'],
  ['msg', (name) => name.startsWith('__substg1.0_')],
];

/**
 * The names of the entries in the directory of the Compound File starting `bytes`, as far as
 * `bytes` holds it; empty when it can't be read.
 */
function entryNames(bytes: Buffer): string[] {
  if (bytes.length < 512) return [];
  const shift = bytes.readUInt16LE(30);
  if (shift !== 9 && shift !== 12) return [];
  const sectorSize = 2 ** shift;
  const sectorAt = (sector: number) => (sector + 1) * sectorSize;
  /** The sector after `sector` in its chain, or `undefined` when that isn't within `bytes`. */
  const next = (sector: number): number | undefined => {
    const perTableSector = sectorSize / 4;
    const tableIndex = Math.floor(sector / perTableSector);
    if (tableIndex >= headerTableSectors) return undefined;
    const tableSector = bytes.readUInt32LE(76 + tableIndex * 4);
    const at = sectorAt(tableSector) + (sector % perTableSector) * 4;
    return tableSector < lastSector && at + 4 <= bytes.length ? bytes.readUInt32LE(at) : undefined;
  };

  const names: string[] = [];
  const seen = new Set<number>();
  let sector: number | undefined = bytes.readUInt32LE(48);
  while (sector !== undefined && sector < lastSector && !seen.has(sector)) {
    seen.add(sector);
    const start = sectorAt(sector);
    if (start + sectorSize > bytes.length) break;
    for (let at = start; at < start + sectorSize; at += entrySize) {
      const nameBytes = Math.min(bytes.readUInt16LE(at + 64), 64);
      if (bytes[at + 66] !== 0 && nameBytes >= 2) {
        names.push(bytes.toString('utf16le', at, at + nameBytes - 2));
      }
    }
    sector = next(sector);
  }
  return names;
}

/**
 * The extension of the old Office type (`doc`, `xls`, `ppt` or `msg`) whose telltale part the
 * Compound File starting `bytes` holds, if its directory lies within `bytes`.
 */
export function oldOfficeExtensionOf(bytes: Buffer): string | undefined {
  const names = entryNames(bytes);
  return telltaleParts.find(([, holds]) => names.some(holds))?.[0];
}

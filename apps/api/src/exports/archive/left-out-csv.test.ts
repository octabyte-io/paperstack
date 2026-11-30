import { describe, expect, it } from 'vitest';
import { leftOutCsv, readLeftOutCsv } from './left-out-csv.js';

// `left out.csv` read back as `paperstack export` reads it, to name what vanished from an export.

describe('left out.csv read back', () => {
  it('gives back every row as written, whatever its title holds', () => {
    const rows = [
      { title: 'Plain', folder: 'Clients/Acme', reason: 'view_only' as const },
      { title: 'He said "no", twice', folder: '', reason: 'deleted_while_running' as const },
      { title: '=SUM(A1) (version 2)', folder: 'Sums', reason: 'missing_or_damaged' as const },
      { title: "'quoted already", folder: 'Two\r\nlines', reason: 'missing_or_damaged' as const },
      { title: '', folder: 'Ünïcode/日本', reason: 'view_only' as const },
    ];

    expect(readLeftOutCsv(leftOutCsv(rows))).toEqual(rows);
  });

  it('reads a file with no rows as none', () => {
    expect(readLeftOutCsv(leftOutCsv([]))).toEqual([]);
  });
});

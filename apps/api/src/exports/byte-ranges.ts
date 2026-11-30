import type { ByteRange } from '@paperstack/storage';

// HTTP Range for an export's download (ADR 0142): its ZIP is large and never changes, so a broken
// download may pick up where it stopped. Only one range is served; anything else gets the whole.

/** The request headers a ranged download reads. */
export interface RangeAsk {
  /** `Range`, such as `bytes=1000-` or `bytes=-500`. */
  range?: string;
  /** `If-Range`: the ETag or `Last-Modified` the client's part came from. */
  ifRange?: string;
}

/** What to send of a file: all of it, one part, or nothing (`416`) for a range past its end. */
type RangeAnswer =
  { kind: 'whole' } | { kind: 'part'; range: ByteRange } | { kind: 'unsatisfiable' };

const singleRange = /^bytes=(\d*)-(\d*)$/u;

/**
 * Which bytes of a file of `size` bytes to send for `ask`. A part is sent only for one well-formed
 * byte range whose `If-Range`, if any, names the file as it is (`validators`, its ETag and
 * `Last-Modified`); a range starting past the end is unsatisfiable; any other `Range` is ignored.
 */
export function rangeOf(ask: RangeAsk, size: number, validators: readonly string[]): RangeAnswer {
  const asked = singleRange.exec(ask.range?.trim() ?? '');
  if (!asked) return { kind: 'whole' };
  if (ask.ifRange !== undefined && !validators.includes(ask.ifRange.trim())) {
    return { kind: 'whole' };
  }
  const [, first = '', last = ''] = asked;
  if (first === '' && last === '') return { kind: 'whole' };
  if (first === '') {
    // A suffix: the last `last` bytes.
    const length = Number(last);
    if (length === 0 || size === 0) return { kind: 'unsatisfiable' };
    return { kind: 'part', range: { start: Math.max(0, size - length), end: size - 1 } };
  }
  const start = Number(first);
  const end = last === '' ? size - 1 : Math.min(Number(last), size - 1);
  if (last !== '' && Number(last) < start) return { kind: 'whole' };
  if (start >= size) return { kind: 'unsatisfiable' };
  return { kind: 'part', range: { start, end } };
}

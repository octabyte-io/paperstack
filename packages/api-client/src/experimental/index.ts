// The api client's `/experimental` entry (see the ADR on experimental parts being reached only on purpose):
// the one place a script imports an experimental export from, so it never depends on one by accident.
// Nothing is experimental at 1.0, so it is empty. Its API report is written like every entry's, but the
// report check skips it: an experimental export may change or go in any minor release (never a patch), with
// a line in the release notes. (A generated method stays as frozen, or as experimental, as its endpoint.)
//
// Each export here carries the `@experimental` doc tag. When one graduates it moves to its promised entry,
// and this entry keeps re-exporting it (still tagged) until 2.0, so a script importing it from here keeps
// working.
export {};

/** How long a plugin section, native or sandboxed, may take to load before it "Couldn't load". */
export const sectionLoadLimitMs = 10_000;

/** What a plugin section says in its box when its UI file or frame couldn't be loaded. */
export function CouldNotLoad() {
  return <p className="px-3 py-2 text-ink-3">Couldn’t load</p>;
}

/**
 * The quiet placeholder while a plugin section loads: at least `height` px tall when given (a
 * sandboxed section's last height), saying "Still loading…" once it is `slow`.
 */
export function SectionLoading({ height, slow = false }: { height?: number; slow?: boolean }) {
  return (
    <div
      aria-label="Loading"
      style={height === undefined ? undefined : { minHeight: height }}
      className="space-y-2 px-3 py-3"
    >
      <div className="h-3 w-3/4 animate-pulse rounded bg-hover" />
      <div className="h-3 w-1/2 animate-pulse rounded bg-hover" />
      {slow && <p className="text-label text-ink-3">Still loading…</p>}
    </div>
  );
}

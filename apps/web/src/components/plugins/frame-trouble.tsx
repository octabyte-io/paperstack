'use client';

import { Button } from '@paperstack/ui/components/button';
import { Hourglass, PlugZap, RotateCw } from 'lucide-react';

// What a sandboxed section shows in its own box when its frame goes wrong (ADR 0105, ADR 0106):
// a grey veil over a frame that stopped answering, or a solid card once it stopped working. Each
// is at least the section's last height, so nothing below it jumps, and grows only when its own
// words need more room. Drawn by our page, never by the frame.

/** The Reload button: the frame starts again at the newest address its plugin has. */
function ReloadButton({ onReload, variant }: { onReload: () => void; variant?: 'primary' }) {
  return (
    <Button size="sm" variant={variant} onClick={onReload}>
      <RotateCw aria-hidden />
      Reload
    </Button>
  );
}

/** The veil over a frame that hasn't answered for a while: Wait keeps waiting, Reload reloads. */
export function FrozenVeil({
  plugin,
  onWait,
  onReload,
}: {
  /** The plugin's display name. */
  plugin: string;
  onWait: () => void;
  onReload: () => void;
}) {
  return (
    <div
      role="alert"
      className="col-start-1 row-start-1 grid place-items-center p-2"
      aria-label={`${plugin} isn’t responding`}
    >
      <div className="flex max-w-full flex-col items-center gap-2 rounded-panel border border-line bg-surface px-4 py-3 text-center shadow-lg">
        <p className="flex items-center gap-1.5 font-medium">
          <Hourglass aria-hidden className="size-4 shrink-0 text-warning" strokeWidth={1.75} />
          {plugin} isn’t responding
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button size="sm" variant="ghost" onClick={onWait}>
            Wait
          </Button>
          <ReloadButton variant="primary" onReload={onReload} />
        </div>
      </div>
    </div>
  );
}

/** The card of a section that stopped working: Reload, and what happened folded away. */
export function StoppedCard({
  plugin,
  happened,
  height,
  onReload,
}: {
  /** The plugin's display name. */
  plugin: string;
  /** What happened, a line each, for whoever looks closer. */
  happened: readonly string[];
  /** The section's last height, the least the card takes. */
  height: number;
  onReload: () => void;
}) {
  return (
    <div role="alert" style={{ minHeight: height }} className="flex items-start gap-2.5 p-3">
      <PlugZap aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" strokeWidth={1.75} />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{plugin} stopped working.</p>
        <p className="mt-0.5 text-label text-ink-2">The rest of this document is fine.</p>
        <details className="mt-1.5 text-label text-ink-3">
          <summary className="cursor-pointer select-none hover:text-ink-2">What happened</summary>
          <ul className="mt-1 space-y-0.5 break-words">
            {happened.map((line, index) => (
              // The same thing can go wrong twice, so each line is known by its place.
              <li key={String(index)}>{line}</li>
            ))}
          </ul>
        </details>
      </div>
      <ReloadButton onReload={onReload} />
    </div>
  );
}

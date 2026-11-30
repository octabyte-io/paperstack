import { type LucideIcon, Puzzle } from 'lucide-react';
import type { PluginUI } from '@/plugin-ui';

/**
 * A plugin's small icon tile, marking what the plugin adds to a screen (its fact lines, say), named
 * by the plugin's shown name.
 */
export function PluginTile({ plugin }: { plugin: Pick<PluginUI, 'displayName'> }) {
  return (
    <span
      role="img"
      aria-label={plugin.displayName}
      title={plugin.displayName}
      className="grid size-4 shrink-0 place-items-center rounded-tile bg-surface-2 text-ink-3 ring-1 ring-line"
    >
      <Puzzle aria-hidden className="size-2.5" strokeWidth={2} />
    </span>
  );
}

/**
 * An icon in the small accent chip that marks a plugin's part of a menu or bar: its heading in the
 * row menu, its list actions in the selection bar. `Icon` turns while `spinning`.
 */
export function PluginIconChip({
  Icon = Puzzle,
  spinning = false,
}: {
  Icon?: LucideIcon;
  spinning?: boolean;
}) {
  return (
    <span className="grid size-5 shrink-0 place-items-center rounded-md bg-accent/10 text-accent">
      <Icon
        aria-hidden
        className={spinning ? 'size-3.5 animate-spin' : 'size-3.5'}
        strokeWidth={1.75}
      />
    </span>
  );
}

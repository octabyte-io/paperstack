import { CodeTag } from '@paperstack/ui/components/code-tag';
import { toneClasses } from '@paperstack/ui/lib/tones';
import { cn } from '@paperstack/ui/lib/cn';
import { FolderX, Puzzle, TriangleAlert } from 'lucide-react';
import type { CantRunHere, UnreadablePluginFolder, WaitingOnPlugins } from '@/plugin-list';

/** One line of a strip: a plugin, and what is the matter with it after its name. */
interface StripLine {
  name: string;
  displayName: string;
  why: string;
}

/**
 * An amber strip at the top of Settings → Plugins titled `title`, one line per plugin of `plugins`
 * ("<name> <why>." then `after`). Nothing when `plugins` is empty.
 */
function PluginsStrip({
  title,
  plugins,
  after,
}: {
  title: string;
  plugins: readonly StripLine[];
  after?: string;
}) {
  if (plugins.length === 0) return null;
  return (
    <section
      aria-label={title}
      className={cn(
        'mx-4 mb-4 flex items-start gap-3 rounded-ctl border p-3 text-sm sm:mx-5',
        toneClasses.warning.box,
      )}
    >
      <TriangleAlert
        aria-hidden
        className={cn('mt-0.5 size-4 shrink-0', toneClasses.warning.text)}
        strokeWidth={1.75}
      />
      <div className="min-w-0">
        <h2 className="font-medium">{title}</h2>
        <ul className="mt-0.5 space-y-0.5 text-ink-2">
          {plugins.map(({ name, displayName, why }) => (
            <li key={name}>
              <span className="font-medium text-ink">{displayName}</span> {why}.
              {after && ` ${after}`}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/**
 * The strip at the top of Settings → Plugins naming each plugin that can't run here and why ("Too
 * New needs PaperStack ^1.2.0, this is 0.9.0."), so version trouble stands out in a long list. Nothing when every plugin can run.
 */
export function CantRunHereStrip({ plugins }: { plugins: CantRunHere[] }) {
  return <PluginsStrip title="Can’t run here" plugins={plugins} />;
}

/**
 * The strip above the plugin table naming each plugin held off because a plugin it needs isn't
 * running, and what it waits on ("AI is held off: it needs OCR >=1.2.0 (it is off)."). Nothing
 * when no plugin waits.
 */
export function WaitingOnPluginsStrip({ plugins }: { plugins: WaitingOnPlugins[] }) {
  return (
    <PluginsStrip
      title="Waiting on another plugin"
      plugins={plugins}
      after="It comes back by itself once that is fixed."
    />
  );
}

/**
 * The "Can't be read" box: each plugin folder that isn't a working plugin, by folder name, with
 * every problem PaperStack found in it, so the reasons can go to the plugin's author. Nothing when
 * every folder could be read.
 */
export function UnreadableFolders({ folders }: { folders: UnreadablePluginFolder[] }) {
  if (folders.length === 0) return null;
  return (
    <section
      aria-label="Can’t be read"
      className="mx-4 mt-6 rounded-panel border border-line bg-surface sm:mx-5"
    >
      <h2 className="flex items-center gap-2 border-b border-line px-4 py-2.5 text-sm font-semibold">
        <FolderX aria-hidden className="size-4 text-danger" strokeWidth={1.75} />
        Can’t be read
      </h2>
      <ul className="divide-y divide-line text-sm">
        {folders.map(({ folder, problems }) => (
          <li key={folder} className="px-4 py-3">
            <span className="font-mono text-xs font-medium break-all">{folder}</span>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-ink-2">
              {problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The calm state of an install with no plugins yet, saying where they go and how one is picked up. */
export function NoPluginsYet() {
  return (
    <div className="flex flex-col items-center border-t border-line px-6 py-16 text-center">
      <span className="grid size-12 place-items-center rounded-full bg-accent/10 text-accent">
        <Puzzle className="size-6" strokeWidth={1.75} />
      </span>
      <h2 className="mt-4 text-base font-semibold">No plugins yet</h2>
      <p className="mt-1 max-w-md text-sm text-ink-2">
        Put a plugin’s folder in the <CodeTag>plugins</CodeTag> folder next to{' '}
        <CodeTag>compose.yaml</CodeTag>, then run{' '}
        <CodeTag>docker compose restart api worker</CodeTag> to pick it up.
      </p>
    </div>
  );
}

/** The line under the list saying a new plugin folder shows only after a restart. */
export function RestartLine() {
  return (
    <p className="px-4 py-4 text-xs text-ink-3 sm:px-5">
      Added a plugin? Restart PaperStack to see it.
    </p>
  );
}

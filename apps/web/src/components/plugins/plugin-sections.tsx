'use client';

import type { PaperStack } from '@octabyte-io/paperstack-api-client';
import { Button } from '@paperstack/ui/components/button';
import { BadgeCheck, Box, RotateCw } from 'lucide-react';
import {
  Component,
  type ComponentType,
  createContext,
  createElement,
  type ErrorInfo,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { LearnMore } from '@/components/learn-more';
import { askPluginCall, type DocumentPluginUI } from '@/components/plugins/plugin-ui-registry';
import { type LoadPluginFile, loadPluginFile } from '@/components/plugins/plugin-ui-shared';
import { SandboxedSection } from '@/components/plugins/sandboxed-section';
import {
  CouldNotLoad,
  SectionLoading,
  sectionLoadLimitMs,
} from '@/components/plugins/section-loading';
import type { Document } from '@/document-list';
import { officialSectionTarget } from '@/learn-more';
import {
  callOutcome,
  type PluginUI,
  sectionCallOutcome,
  type SectionCallOutcome,
  sectionDocument,
  type SectionOn,
  sectionPerson,
} from '@/plugin-ui';
import { screenApi } from '@/plugin-screen-api';
import type { Action, PersonLooking } from '@/signed-in';

// Plugin sections (ADR 0102): each is a component of its plugin's UI file, loaded only when one of
// its sections shows and never waited for by the core page. A file that fails, or hasn't loaded
// after 10 seconds, says "Couldn't load"; a section that throws, or that the file lacks, says
// "Couldn't show this part", each on its own, so one broken plugin never breaks the panel.

/**
 * How the page loads a plugin UI file: the browser's `import()` after filling the shared object.
 * Tests give fake UI modules instead.
 */
export const PluginFileLoading = createContext<LoadPluginFile>(loadPluginFile);

/** The files loading or loaded so far, by loader and address: each is loaded once per page. */
const loads = new WeakMap<LoadPluginFile, Map<string, Promise<unknown>>>();

/** The module at `address`, loading it with `load` the first time; a failure is tried again later. */
function loadOnce(load: LoadPluginFile, address: string): Promise<unknown> {
  const mine = loads.get(load) ?? new Map<string, Promise<unknown>>();
  loads.set(load, mine);
  const known = mine.get(address);
  if (known) return known;
  const loading = load(address);
  mine.set(address, loading);
  loading.catch(() => mine.delete(address));
  return loading;
}

/** Adds the stylesheet at `address` to the page, once. */
function addStylesheet(address: string): void {
  const already = [...document.head.querySelectorAll('link[rel="stylesheet"]')].some(
    (link) => link.getAttribute('href') === address,
  );
  if (already) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = address;
  document.head.append(link);
}

/** Where a plugin's UI file is: loading, failed (or too slow), or loaded as `module`. */
export type FileState =
  { kind: 'loading' } | { kind: 'failed' } | { kind: 'loaded'; module: unknown };

/** The UI file at `file` (none when `null`), its CSS at `css` added to the page first. */
export function usePluginFile({ file, css }: Pick<PluginUI, 'file' | 'css'>): FileState {
  const load = useContext(PluginFileLoading);
  const [state, setState] = useState<FileState>({ kind: 'loading' });
  useEffect(() => {
    let gone = false;
    const timer = setTimeout(() => {
      setState((now) => (now.kind === 'loading' ? { kind: 'failed' } : now));
    }, sectionLoadLimitMs);
    if (css !== null) addStylesheet(css);
    const loading = file === null ? Promise.reject(new Error('No UI file')) : loadOnce(load, file);
    loading.then(
      (module) => {
        if (!gone) setState({ kind: 'loaded', module });
      },
      () => {
        if (!gone) setState({ kind: 'failed' });
      },
    );
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [file, css, load]);
  return state;
}

/**
 * What a settings section is given (the SDK's `SettingsSectionProps`): a section's props with no
 * `document`.
 */
export interface SettingsSectionProps {
  person: ReturnType<typeof sectionPerson>;
  can: (action: Action) => boolean;
  call: (name: string, input: unknown) => Promise<SectionCallOutcome>;
  /** The api as the person looking, through this plugin (ADR 0106). */
  api: PaperStack;
  refresh: () => void;
  plugin: { name: string; version: string };
}

/** What a section is given (the SDK's `SectionProps`). */
interface SectionProps extends SettingsSectionProps {
  document: ReturnType<typeof sectionDocument>;
}

/** The api client of plugin `name` as the person looking, made once per plugin. */
export function usePluginApi(name: string): PaperStack {
  // One client per plugin, so a part's effects that depend on it don't run again on each draw.
  return useMemo(() => screenApi(name), [name]);
}

/**
 * The props every plugin-drawn part is given, for `person` looking at `plugin`'s part: `call`
 * runs its calls and `refresh` draws it afresh.
 */
export function partProps({
  plugin,
  person,
  api,
  call,
  refresh,
}: Pick<SettingsSectionProps, 'api' | 'call' | 'refresh'> & {
  plugin: Pick<PluginUI, 'name' | 'version'>;
  person: PersonLooking;
}): SettingsSectionProps {
  return {
    person: Object.freeze(sectionPerson(person)),
    can: (action) => person.can.includes(action),
    call,
    api,
    refresh,
    plugin: Object.freeze({ name: plugin.name, version: plugin.version }),
  };
}

/** A plugin part's title, small and upper case above its card. */
export function PartTitle({ title }: { title: string }) {
  return <h3 className="text-xs font-medium tracking-wide text-ink-3 uppercase">{title}</h3>;
}

/**
 * The component `key` of a loaded UI file's `list` (in its default export: `sections`, `tabs` or
 * `settingsSections`), if it has one.
 */
export function partOf<Props>(
  module: unknown,
  list: 'sections' | 'tabs' | 'settingsSections',
  key: string,
): ComponentType<Props> | undefined {
  const ui = (module as { default?: Partial<Record<typeof list, Record<string, unknown>>> } | null)
    ?.default;
  const parts = ui?.[list];
  const found = parts && Object.hasOwn(parts, key) ? parts[key] : undefined;
  const drawable = typeof found === 'function' || (typeof found === 'object' && found !== null);
  return drawable ? (found as ComponentType<Props>) : undefined;
}

/** "Couldn't show this part", with "Try again" given `onRetry`. */
export function CouldNotShow({ onRetry }: { onRetry?: () => void }) {
  return (
    <div className="flex items-center gap-2 px-3 py-2 text-ink-3">
      <span className="flex-1">Couldn’t show this part</span>
      {onRetry && (
        <Button variant="ghost" size="sm" onClick={onRetry}>
          <RotateCw aria-hidden />
          Try again
        </Button>
      )}
    </div>
  );
}

/** One section's own error catcher: a throw shows "Couldn't show this part" and is logged. */
export class SectionCatcher extends Component<
  { plugin: string; section: string; children: ReactNode },
  { failed: boolean; tries: number }
> {
  override state = { failed: false, tries: 0 };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(
      `Plugin ${this.props.plugin}: its section "${this.props.section}" couldn’t show.`,
      error,
      info.componentStack,
    );
  }

  override render() {
    if (this.state.failed)
      return (
        <CouldNotShow
          onRetry={() => {
            this.setState(({ tries }) => ({ failed: false, tries: tries + 1 }));
          }}
        />
      );
    // Each try draws the section afresh.
    return <div key={this.state.tries}>{this.props.children}</div>;
  }
}

/**
 * The props of `plugin`'s section (or tab) on `document` for `person`: its `call` runs the plugin's
 * calls on the document, and hears `onOff` when one is refused as the plugin no longer runs.
 */
export function useSectionProps(
  ui: DocumentPluginUI,
  plugin: PluginUI,
  document: Document,
  person: PersonLooking,
  onOff?: () => void,
): SectionProps {
  const { refresh } = ui;
  const api = usePluginApi(plugin.name);
  const documentId = document.id;
  // `call` goes by the document's id only, so it stays the same one as the document is read again
  // (after a section's `refresh()`), and a section's effects on it don't start over.
  const call = useCallback<SectionProps['call']>(
    (name, input) =>
      askPluginCall({ plugin, call: name, documentId, input }, (status, body) => {
        if (callOutcome(plugin, status, body).kind === 'off') onOff?.();
        return sectionCallOutcome(plugin, status, body);
      }),
    [plugin, documentId, onOff],
  );
  return useMemo<SectionProps>(
    () => ({
      document: Object.freeze(sectionDocument(document)),
      ...partProps({
        plugin,
        person,
        api,
        call,
        refresh: () => {
          refresh(document);
        },
      }),
    }),
    [document, person, plugin, api, call, refresh],
  );
}

/** The card a plugin-drawn body sits in, marked "Official plugin" on top. */
export function OfficialCard({ children }: { children: ReactNode }) {
  return (
    <div className="mt-1 rounded-panel border border-line bg-surface text-sm">
      <p className="flex items-center gap-1.5 border-b border-line px-3 py-1.5 text-xs text-ink-3">
        <BadgeCheck aria-hidden className="size-3.5" />
        Official plugin
      </p>
      {children}
    </div>
  );
}

/**
 * The card the body of a plugin that isn't official sits in, drawn in its sandboxed frame: marked
 * "Not official · sandboxed" on top, with a dashed edge.
 */
export function SandboxedCard({ children }: { children: ReactNode }) {
  return (
    <div className="mt-1 rounded-panel border border-dashed border-line bg-surface text-sm">
      <p className="flex items-center gap-1.5 border-b border-dashed border-line px-3 py-1.5 text-xs text-ink-3">
        <Box aria-hidden className="size-3.5" />
        Not official · sandboxed
      </p>
      {children}
    </div>
  );
}

/**
 * What `plugin`'s UI file draws as its `part` of `list`, given `props`: a placeholder while the file
 * loads, "Couldn't load" when it fails, "Couldn't show this part" when it lacks the part or the part
 * throws. The file loads only once this shows.
 */
export function PluginPart({
  plugin,
  list,
  part,
  props,
}: {
  plugin: PluginUI;
  list: 'sections' | 'tabs';
  part: string;
  props: SectionProps;
}) {
  const file = usePluginFile(plugin);
  if (file.kind === 'loading') return <SectionLoading />;
  if (file.kind === 'failed') return <CouldNotLoad />;
  const Drawn = partOf<SectionProps>(file.module, list, part);
  if (!Drawn) return <CouldNotShow />;
  return (
    // What the plugin draws itself is marked as the plugin's.
    <div data-plugin={plugin.name}>
      <SectionCatcher plugin={plugin.name} section={part}>
        {/* A component of the plugin's file, looked up by its key, never made here. */}
        {createElement(Drawn, props)}
      </SectionCatcher>
    </div>
  );
}

/** A native section of an official plugin: what its UI file draws, in our page. */
function NativeSection({
  ui,
  entry: { plugin, section },
  document,
  person,
}: {
  ui: DocumentPluginUI;
  entry: SectionOn;
  document: Document;
  person: PersonLooking;
}) {
  const props = useSectionProps(ui, plugin, document, person);
  return <PluginPart plugin={plugin} list="sections" part={section.key} props={props} />;
}

/**
 * One plugin section on `document`: its title (with "Learn more" on the OCR and AI sections), and
 * inside a solid card what its plugin draws: natively for an official plugin, else in a sandboxed
 * frame (ADR 0105).
 */
function PluginSection({
  ui,
  entry,
  document,
  person,
}: {
  ui: DocumentPluginUI;
  entry: SectionOn;
  document: Document;
  person: PersonLooking;
}) {
  const { plugin, section } = entry;
  // Only an official plugin, drawn natively, links to its User guide page.
  const guide = plugin.frame === null ? officialSectionTarget(plugin.name, section.key) : undefined;
  return (
    <section aria-label={section.title} className="mt-4">
      <div className="flex h-7 items-center justify-between gap-3">
        <PartTitle title={section.title} />
        {guide && <LearnMore target={guide} />}
      </div>
      <div className="mt-1 rounded-panel border border-line bg-surface text-sm">
        {plugin.frame === null ? (
          <NativeSection ui={ui} entry={entry} document={document} person={person} />
        ) : (
          <SandboxedSection
            plugin={plugin}
            frame={plugin.frame}
            section={section}
            document={document}
            person={person}
            onRefresh={() => {
              ui.refresh(document);
            }}
            onTurnedOff={() => {
              ui.turnedOffNoted(plugin);
            }}
            onStale={ui.reread}
          />
        )}
      </div>
    </section>
  );
}

/**
 * The plugin sections `document` shows to `person`, under Tags in the Details tab (none in the
 * trash, given `inTrash`, or where plugins can't see it).
 */
export function PluginSections({
  ui,
  document,
  person,
  inTrash = false,
}: {
  ui: DocumentPluginUI;
  document: Document;
  person: PersonLooking;
  inTrash?: boolean;
}) {
  return ui.sections(document, inTrash).map((entry) => (
    <PluginSection
      // A native section starts afresh with a new UI file; a frame reloads itself in place.
      key={`${entry.plugin.name}/${entry.section.key}/${entry.plugin.file ?? 'frame'}`}
      ui={ui}
      entry={entry}
      document={document}
      person={person}
    />
  ));
}

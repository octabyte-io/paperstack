'use client';

import { showToast } from '@paperstack/ui/components/toast';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { FrozenVeil, StoppedCard } from '@/components/plugins/frame-trouble';
import {
  answersNotFound,
  FrameTag,
  oneTimeCode,
  panelHeightOf,
  roomBelow,
} from '@/components/plugins/sandboxed-frame';
import { copySectionText } from '@/components/plugins/copy-text';
import { askPluginCall } from '@/components/plugins/plugin-ui-registry';
import { askSettingsCall } from '@/components/plugins/settings-calls';
import {
  CouldNotLoad,
  SectionLoading,
  sectionLoadLimitMs,
} from '@/components/plugins/section-loading';
import { usePageTheme } from '@/components/use-page-theme';
import { usePhone } from '@/components/use-phone';
import type { Document } from '@/document-list';
import {
  type ApiOutcome,
  frameCap,
  frameHeight,
  openBridge,
  type PageBridge,
} from '@/plugin-bridge';
import { NotAnApiAddress, type ScreenRequest, sendThroughScreen } from '@/plugin-screen-api';
import {
  type PluginUI,
  sectionCallOutcome,
  sectionDocument,
  type SectionOn,
  sectionPerson,
} from '@/plugin-ui';
import type { PersonLooking } from '@/signed-in';

// A plugin section of a plugin that isn't official (ADR 0105, ADR 0106): drawn by its plugin's
// frame page inside a sandboxed frame, which reaches nothing but our page over the message
// bridge. Our page sends it the section props and the theme; it tells our page its height, and
// asks our page to run its plugin's calls, send its api requests, read the document page again,
// show a toast or put text on the clipboard. As a plugin's settings section (ADR 0109) it is given no document and its calls
// run only the plugin's settings calls. It stays hidden behind the loading placeholder until its
// first draw, so it never flashes.
//
// Whatever goes wrong shows in its own box, at the section's last height, and the rest of the
// page keeps working: "Still loading…" after 1.5 s; a frame that hasn't answered our page's ping
// for 3 s greys out with Wait and Reload; a crash its starter code reports, or no draw within
// 10 s, starts it again once quietly, then shows the stopped-working card, with no more starts of
// its own. Reload and that quiet start use the plugin's newest address, reading `plugin-ui` once
// more when it answers 404. A new address from a re-read loads in place.
//
// A section that fills (a plugin tab) is as tall as the room left in its panel, whatever its
// content, which scrolls inside the frame; its loading and trouble states fill that room too.

/** How long a frame may load before it says "Still loading…"; it is given up like a native one. */
const slowLoadMs = 1_500;

/** Our page pings a drawn frame every `everyMs`; one that hasn't answered for `frozenMs` greys out. */
const pinging = { everyMs: 1_000, frozenMs: 3_000 } as const;

/** How tall a section's box is before its frame ever drew, in px. */
const firstHeight = 96;

/**
 * Sends the frame's api `request` as the person looking through `plugin`: the api's whole
 * response, `not_an_api_address` for an address outside the api, or `unreachable` with no answer.
 */
async function apiOutcome(plugin: string, request: ScreenRequest): Promise<ApiOutcome> {
  try {
    return { ok: true, ...(await sendThroughScreen(plugin, request)) };
  } catch (error) {
    if (error instanceof NotAnApiAddress)
      return { ok: false, code: error.code, message: error.message };
    return { ok: false, code: 'unreachable', message: 'PaperStack couldn’t be reached.' };
  }
}

/**
 * Where a frame is: loading (hidden; `slow` once "Still loading…" shows), drawn `content` px tall
 * in a panel `panel` px tall (greyed out while `frozen`), stopped working, or refused for a bridge
 * version our page doesn't know.
 */
type FrameState =
  | { kind: 'loading'; slow: boolean }
  | { kind: 'drawn'; content: number; panel: number; frozen: boolean }
  | { kind: 'stopped' }
  | { kind: 'refused' };

/**
 * One start of the frame: its one-time code, and its address, none while it is checked; `lost`
 * when that check found the address answering 404 even after `plugin-ui` was read again.
 */
interface Start {
  readonly code: string;
  readonly address: string | undefined;
  readonly lost?: true;
}

const loading: FrameState = { kind: 'loading', slow: false };

/** Nothing to listen to: whether the page is in the browser never changes once it is. */
const noChanges = () => () => undefined;

/**
 * Whether the page is drawn in the browser, not on the server or while the browser takes over the
 * server's page. A frame is drawn only then: its address carries the one-time code our page waits
 * to hear back, and the browser would keep a server-drawn frame with the server's code.
 */
const useInBrowser = () =>
  useSyncExternalStore(
    noChanges,
    () => true,
    () => false,
  );

/**
 * Where a frame's section shows: on the open `document`, or on its plugin's settings page, where
 * it runs only its plugin's `settingsCalls` and is given no document (ADR 0109).
 */
type ShownOn =
  | { document: Document; settingsCalls?: never }
  | { document?: never; settingsCalls: readonly string[] };

/**
 * A plugin section drawn in a sandboxed frame, at the plugin's frame page `frame`: on a document,
 * or as its settings section, which the frame's address names as such.
 */
export function SandboxedSection({
  plugin,
  frame,
  section,
  document,
  settingsCalls,
  person,
  fill = false,
  onRefresh,
  onTurnedOff,
  onStale,
}: ShownOn & {
  plugin: Pick<PluginUI, 'name' | 'displayName' | 'version'>;
  /** The plugin's newest frame page address. */
  frame: string;
  section: Pick<SectionOn['section'], 'key' | 'title'>;
  person: PersonLooking;
  /** Fills the room left in its panel, as a plugin tab does, rather than fitting its content. */
  fill?: boolean;
  /** Reads the document page again, as the section's `refresh()` asks. */
  onRefresh: () => void;
  /** Takes the plugin's entries off the page: a request of the frame found it turned off. */
  onTurnedOff: () => void;
  /** Reads `plugin-ui` again, as when the frame's address answers 404. */
  onStale: () => Promise<void>;
}) {
  const [start, setStart] = useState<Start>(() => ({ code: oneTimeCode(), address: frame }));
  const [state, setState] = useState<FrameState>(loading);
  const [lastHeight, setLastHeight] = useState(firstHeight);
  // A new address from a re-read loads in place, at once.
  const [loadedFrame, setLoadedFrame] = useState(frame);
  if (frame !== loadedFrame) {
    setLoadedFrame(frame);
    setStart({ code: oneTimeCode(), address: frame });
    setState(loading);
  }
  const frameRef = useRef<HTMLIFrameElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  // The room a filling frame takes, worked out once its box is on the page.
  const [room, setRoom] = useState<number>();
  const measureRoom = useCallback(() => {
    if (fill && boxRef.current) setRoom(roomBelow(boxRef.current));
  }, [fill]);
  useLayoutEffect(measureRoom, [measureRoom]);
  const bridge = useRef<PageBridge>(undefined);
  const inBrowser = useInBrowser();
  const theme = usePageTheme();
  const phone = usePhone();
  // What the frame's requests act on: always this plugin and the document open now.
  const current = useRef({
    plugin,
    document,
    settingsCalls,
    frame,
    phone,
    onRefresh,
    onTurnedOff,
    onStale,
  });
  useEffect(() => {
    current.current = {
      plugin,
      document,
      settingsCalls,
      frame,
      phone,
      onRefresh,
      onTurnedOff,
      onStale,
    };
  });
  // Whether the one quiet start is used up, the start that failed last, and what went wrong.
  const quietStartUsed = useRef(false);
  const failedCode = useRef<string>(undefined);
  const [happened, setHappened] = useState<readonly string[]>([]);

  /**
   * Starts the frame again at the plugin's newest address. When it answers 404, `plugin-ui` is
   * read again: a new address it gives loads as any new address does; the same one is lost.
   */
  const restart = useCallback(async () => {
    const code = oneTimeCode();
    setStart({ code, address: undefined });
    setState(loading);
    const tried = current.current.frame;
    const lost = await answersNotFound(tried);
    if (lost) await current.current.onStale();
    // A newer start (a new address, or another reload) has taken over meanwhile.
    setStart((now) =>
      now.code !== code
        ? now
        : lost
          ? { code, address: undefined, lost }
          : { code, address: tried },
    );
  }, []);

  /** The start `code` went wrong, as `why` says: once more quietly, then the stopped card. */
  const fail = useCallback(
    (code: string, why: string) => {
      if (failedCode.current === code) return;
      failedCode.current = code;
      setHappened((before) => [...before, why]);
      if (quietStartUsed.current) {
        setState({ kind: 'stopped' });
        return;
      }
      quietStartUsed.current = true;
      void restart();
    },
    [restart],
  );

  /** The person's Reload: one more start, with no quiet one after it. */
  const reload = useCallback(() => {
    quietStartUsed.current = true;
    setHappened([]);
    void restart();
  }, [restart]);

  const heard = useRef(0);
  useEffect(() => {
    const { code, address } = start;
    if (address === undefined) return;
    // Only the latest height counts, taken at most once per frame drawn.
    let latest: number | undefined;
    let waiting: number | undefined;
    const take = () => {
      waiting = undefined;
      const content = latest ?? 0;
      const panel = panelHeightOf(frameRef.current);
      setState((now) => ({
        kind: 'drawn',
        content,
        panel,
        frozen: now.kind === 'drawn' && now.frozen,
      }));
      setLastHeight(frameHeight(content, frameCap(current.current.phone, panel)));
    };
    const opened = openBridge({
      frame: () => frameRef.current?.contentWindow ?? null,
      code,
      plugin: plugin.name,
      hearing: {
        resized: (height) => {
          latest = height;
          waiting ??= requestAnimationFrame(take);
        },
        unknownVersion: () => {
          setState({ kind: 'refused' });
        },
        call: (name, input) => {
          const { plugin: own, document: open, settingsCalls: allowed } = current.current;
          if (allowed) return askSettingsCall(own, allowed, name, input);
          return askPluginCall(
            { plugin: own, call: name, documentId: open?.id, input },
            (status, body) => sectionCallOutcome(own, status, body),
          );
        },
        api: (request) => apiOutcome(current.current.plugin.name, request),
        refresh: () => {
          current.current.onRefresh();
        },
        toast: (text, tone) => {
          showToast(text, { tone });
        },
        copy: (text) => {
          void copySectionText(text);
        },
        pong: () => {
          heard.current = Date.now();
          setState((now) => (now.kind === 'drawn' && now.frozen ? { ...now, frozen: false } : now));
        },
        crashed: (message) => {
          fail(code, `It stopped with an error: ${message.slice(0, 500)}`);
        },
        turnedOff: () => {
          current.current.onTurnedOff();
        },
      },
    });
    bridge.current = opened;
    return () => {
      if (waiting !== undefined) cancelAnimationFrame(waiting);
      opened.close();
    };
  }, [start, plugin.name, fail]);

  // A frame still loading says so after 1.5 s and is given up after 10 s.
  const isLoading = state.kind === 'loading' && start.address !== undefined;
  useEffect(() => {
    if (!isLoading) return;
    const slow = setTimeout(() => {
      setState((now) => (now.kind === 'loading' ? { ...now, slow: true } : now));
    }, slowLoadMs);
    const most = setTimeout(() => {
      fail(
        start.code,
        `It didn’t finish loading within ${String(sectionLoadLimitMs / 1000)} seconds.`,
      );
    }, sectionLoadLimitMs);
    return () => {
      clearTimeout(slow);
      clearTimeout(most);
    };
  }, [isLoading, start.code, fail]);

  // A drawn frame is pinged every second; one that hasn't answered for 3 s is frozen.
  const isDrawn = state.kind === 'drawn';
  useEffect(() => {
    if (!isDrawn) return;
    heard.current = Date.now();
    const timer = setInterval(() => {
      bridge.current?.ping();
      if (Date.now() - heard.current < pinging.frozenMs) return;
      setState((now) => (now.kind === 'drawn' && !now.frozen ? { ...now, frozen: true } : now));
    }, pinging.everyMs);
    return () => {
      clearInterval(timer);
    };
  }, [isDrawn, start.code]);

  // The panel's height is worked out again when the phone turns or the screen resizes.
  useEffect(() => {
    const measure = () => {
      measureRoom();
      setState((now) =>
        now.kind === 'drawn' ? { ...now, panel: panelHeightOf(frameRef.current) } : now,
      );
    };
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('resize', measure);
    };
  }, [measureRoom]);

  useEffect(() => {
    bridge.current?.props({
      ...(document && { document: sectionDocument(document) }),
      person: sectionPerson(person),
      plugin: { name: plugin.name, version: plugin.version },
      // `system.view` is PaperStack's own (Settings → System), never one a plugin names.
      can: person.can.filter((action) => action !== 'system.view'),
    });
  }, [document, person, plugin.name, plugin.version, start]);

  useEffect(() => {
    bridge.current?.theme(theme);
  }, [theme, start]);

  // How tall its box is while it isn't drawn: a filling one takes its room.
  const boxHeight = fill ? (room ?? lastHeight) : lastHeight;
  if (state.kind === 'refused') return <CouldNotLoad />;
  if (state.kind === 'stopped' || start.lost)
    return (
      <StoppedCard
        plugin={plugin.displayName}
        happened={
          start.lost
            ? [...happened, 'Its screen’s address answered 404, even after looking again.']
            : happened
        }
        height={boxHeight}
        onReload={reload}
      />
    );
  // The frame page draws the part (a section, tab or settings section) its address names.
  const hash = new URLSearchParams({ section: section.key, code: start.code });
  return (
    <div ref={boxRef} className="relative grid overflow-hidden rounded-panel">
      {state.kind === 'loading' && (
        <div className="col-start-1 row-start-1">
          <SectionLoading height={boxHeight} slow={state.slow} />
        </div>
      )}
      {inBrowser && start.address !== undefined && (
        <FrameTag
          key={start.code}
          frameRef={frameRef}
          address={`${start.address}#${hash.toString()}`}
          title={section.title}
          height={
            state.kind !== 'drawn'
              ? undefined
              : fill
                ? boxHeight
                : frameHeight(state.content, frameCap(phone, state.panel))
          }
          greyed={state.kind === 'drawn' && state.frozen}
        />
      )}
      {state.kind === 'drawn' && state.frozen && (
        <FrozenVeil
          plugin={plugin.displayName}
          onWait={() => {
            heard.current = Date.now();
            setState({ ...state, frozen: false });
          }}
          onReload={reload}
        />
      )}
    </div>
  );
}

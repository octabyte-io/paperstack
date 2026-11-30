// The frame's half of the message bridge (ADR 0106), private to PaperStack: both halves ship with
// the same PaperStack (our page's half is in the web app). The frame says "ready" to its parent
// with the one-time code from its address and its bridge version, takes a private port from its
// parent only, then hears the section props and the theme over that port and tells our page its
// height. A section's `call()`, its `api` requests, `refresh()` and the SDK's `toast()` and
// `copyText()` go to our page over the same port, and each request's answer comes back matched by its id. It answers our
// page's `ping` with `pong`, so our page can tell a frame that is stuck, and reports an error that
// broke its section with `crashed` (one caught before the port came is reported once it comes).
// Every message's shape is checked; a bad one is dropped and logged.
import { PaperStack } from '@octabyte-io/paperstack-api-client';
import { isObject } from '@paperstack/limits';
import { createElement, type FunctionComponent } from 'react';
import { flushSync } from 'react-dom';
import type { createRoot } from 'react-dom/client';

/** What the starter code keeps of the frame, read by the bridge once it is there. */
export interface Frame {
  readonly bridgeVersion: number;
  /** Draws the frame's section into its page. */
  readonly createRoot: typeof createRoot;
  /** What the plugin's UI file gave `defineUI`, once it ran. */
  ui: unknown;
  /** Asks our page to show `text` as a toast; nothing before the bridge has its port. */
  toast: (text: string, tone: 'success' | 'error') => void;
  /** Asks our page to put `text` on the clipboard; nothing before the bridge has its port. */
  copy: (text: string) => void;
  /** Tells our page an error broke the section, saying `message`; kept until the port comes. */
  crash: (message: string) => void;
  /** The first crash caught before the bridge had its port. */
  crashed: string | undefined;
}

/** What `error` says, as a crash report carries it. */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** What the frame asks of our page. */
type FrameRequest =
  | { type: 'resize'; height: number }
  | { type: 'call'; id: number; name: string; input: unknown }
  | {
      type: 'api';
      id: number;
      method: string;
      path: string;
      headers: [string, string][];
      body: ArrayBuffer | null;
    }
  | { type: 'refresh' }
  | { type: 'toast'; text: string; tone: 'success' | 'error' }
  | { type: 'copy'; text: string }
  | { type: 'pong' }
  | { type: 'crashed'; message: string };

/** The section props as our page sends them, plain data: no document for a settings section. */
interface SentProps {
  readonly document?: Record<string, unknown>;
  readonly person: Record<string, unknown>;
  readonly plugin: Record<string, unknown>;
  readonly can: readonly string[];
}

/** Whether `data` is well-shaped section props. */
const isProps = (data: unknown): data is { type: 'props'; props: SentProps } =>
  isObject(data) &&
  data.type === 'props' &&
  isObject(data.props) &&
  (data.props.document === undefined || isObject(data.props.document)) &&
  isObject(data.props.person) &&
  typeof data.props.person.language === 'string' &&
  isObject(data.props.plugin) &&
  Array.isArray(data.props.can) &&
  data.props.can.every((action) => typeof action === 'string');

/** Whether `data` is a well-shaped theme. */
const isTheme = (data: unknown): data is { type: 'theme'; theme: 'light' | 'dark' } =>
  isObject(data) && data.type === 'theme' && (data.theme === 'light' || data.theme === 'dark');

/** Whether `data` is a well-shaped answer to a request. */
const isAnswer = (data: unknown): data is { type: 'answer'; id: number; outcome: unknown } =>
  isObject(data) && data.type === 'answer' && typeof data.id === 'number' && isObject(data.outcome);

const dropped = (data: unknown) => {
  console.error('PaperStack frame: our page sent a badly shaped message, dropped.', data);
};

/** The lists of `defineUI` a frame draws from: keys are unique across a plugin's whole `ui` block. */
const drawnLists = ['sections', 'tabs', 'settingsSections'] as const;

/** The section, tab or settings section `key` the UI file gave `defineUI`, if it gave one. */
function sectionOf(ui: unknown, key: string): FunctionComponent<object> | undefined {
  for (const list of drawnLists) {
    const parts = isObject(ui) && isObject(ui[list]) ? ui[list] : undefined;
    const found = parts && Object.hasOwn(parts, key) ? parts[key] : undefined;
    if (typeof found === 'function') return found as FunctionComponent<object>;
  }
  return undefined;
}

/** Puts `theme` on the frame's own page, so its colours change without drawing again. */
function applyTheme(theme: 'light' | 'dark'): void {
  const root = document.documentElement;
  root.classList.toggle('dark', theme === 'dark');
  root.style.colorScheme = theme;
}

/** What a section asks our page through its props. */
interface Asking {
  readonly call: (name: string, input: unknown) => Promise<unknown>;
  readonly api: PaperStack;
  readonly refresh: () => void;
}

/**
 * The frame has no address of its own: its api-client is pointed at this stand-in, and only the
 * path and query of each request go to our page, which sends it on to PaperStack's own api.
 */
const apiBase = 'https://paperstack.invalid';

/** Why our page sent no request (such as `too_busy`), as the `cause` of the client's error. */
class RequestRefused extends Error {
  override readonly name = 'PaperStackBridgeError';

  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Whether `outcome` is the api's whole response, as our page sends it on. */
const isApiAnswer = (
  outcome: Record<string, unknown>,
): outcome is { ok: true; status: number; headers: [string, string][]; body: ArrayBuffer } =>
  outcome.ok === true &&
  typeof outcome.status === 'number' &&
  Array.isArray(outcome.headers) &&
  Object.prototype.toString.call(outcome.body) === '[object ArrayBuffer]';

/** Whether a response of `status` has no body at all. */
const bodiless = (status: number) => [101, 204, 205, 304].includes(status);

/** The `Response` the api-client reads from what our page answered `outcome`. */
function responseOf(outcome: unknown): Response {
  if (isObject(outcome) && isApiAnswer(outcome)) {
    const { status, headers, body } = outcome;
    return new Response(bodiless(status) ? null : body, { status, headers });
  }
  const refused = isObject(outcome) ? outcome : {};
  throw new RequestRefused(
    typeof refused.code === 'string' ? refused.code : 'unreachable',
    typeof refused.message === 'string' ? refused.message : 'PaperStack couldn’t be reached.',
  );
}

/** The section props drawn from what our page sent, asking our page through `asking`. */
const propsOf = ({ document: shown, person, plugin, can }: SentProps, asking: Asking) => ({
  // A settings section is given no document (ADR 0109).
  ...(shown && { document: Object.freeze({ ...shown }) }),
  person: Object.freeze({ ...person }),
  plugin: Object.freeze({ ...plugin }),
  can: (action: string) => can.includes(action),
  call: asking.call,
  api: asking.api,
  refresh: asking.refresh,
});

/** Starts the frame's half of the bridge for `frame`, once the page (and its UI file) has run. */
export function startBridge(frame: Frame): void {
  const hash = new URLSearchParams(location.hash.slice(1));
  const key = hash.get('section') ?? '';
  const code = hash.get('code') ?? '';
  let port: MessagePort | undefined;
  let root: ReturnType<typeof createRoot> | undefined;
  const place = document.createElement('div');
  // Its own block, so the height our page is told includes its content's margins.
  place.style.display = 'flow-root';

  const tell = (request: FrameRequest) => {
    port?.postMessage(request);
  };
  const tellHeight = () => {
    tell({ type: 'resize', height: place.getBoundingClientRect().height });
  };
  // Each request waits for the answer our page sends to its id; our page answers every one, at
  // the latest when it times out.
  const waiting = new Map<number, (outcome: unknown) => void>();
  let lastId = 0;
  const ask = (request: (id: number) => FrameRequest) =>
    new Promise<unknown>((resolve) => {
      lastId += 1;
      const id = lastId;
      waiting.set(id, resolve);
      try {
        tell(request(id));
      } catch (error) {
        // A request that isn't plain data can't be sent at all.
        waiting.delete(id);
        throw error;
      }
    });
  const asking: Asking = {
    call: (name, input) => ask((id) => ({ type: 'call', id, name, input })),
    api: new PaperStack({
      url: apiBase,
      fetch: async (request) => {
        const address = new URL(request.url);
        const body = request.body === null ? null : await request.arrayBuffer();
        const outcome = await ask((id) => ({
          type: 'api',
          id,
          method: request.method,
          path: address.pathname + address.search,
          headers: [...request.headers],
          body,
        }));
        return responseOf(outcome);
      },
    }),
    refresh: () => {
      tell({ type: 'refresh' });
    },
  };
  frame.toast = (text, tone) => {
    tell({ type: 'toast', text, tone });
  };
  frame.copy = (text) => {
    tell({ type: 'copy', text });
  };
  const answered = (id: number, outcome: unknown) => {
    const resolve = waiting.get(id);
    waiting.delete(id);
    resolve?.(outcome);
  };

  const draw = (props: SentProps) => {
    const Section = sectionOf(frame.ui, key);
    if (!Section) {
      frame.crash(`The UI file has no section "${key}".`);
      return;
    }
    if (!root) {
      document.body.append(place);
      root = frame.createRoot(place, {
        onUncaughtError: (error) => {
          frame.crash(errorText(error));
        },
      });
      new ResizeObserver(tellHeight).observe(place);
    }
    const drawing = root;
    flushSync(() => {
      drawing.render(createElement(Section, propsOf(props, asking)));
    });
    tellHeight();
  };

  const hear = ({ data }: MessageEvent) => {
    if (isProps(data)) draw(data.props);
    else if (isTheme(data)) applyTheme(data.theme);
    else if (isAnswer(data)) answered(data.id, data.outcome);
    else if (isObject(data) && data.type === 'ping') tell({ type: 'pong' });
    else dropped(data);
  };

  const takePort = (event: MessageEvent) => {
    const handed = event.ports[0];
    if (port || event.source !== window.parent || !handed) return;
    if (!isObject(event.data) || event.data.type !== 'port') {
      dropped(event.data);
      return;
    }
    window.removeEventListener('message', takePort);
    port = handed;
    port.onmessage = hear;
    frame.crash = (message) => {
      tell({ type: 'crashed', message });
    };
    if (frame.crashed !== undefined) frame.crash(frame.crashed);
  };
  window.addEventListener('message', takePort);
  // A form inside the frame works when Enter is pressed, its own handlers run first, but it never
  // goes anywhere: the frame page is never left or reloaded.
  window.addEventListener('submit', (event) => {
    event.preventDefault();
  });

  // Our page is the frame's parent: the frame has no address of its own, so it can't name one.
  window.parent.postMessage({ type: 'ready', code, bridgeVersion: frame.bridgeVersion }, '*');
}

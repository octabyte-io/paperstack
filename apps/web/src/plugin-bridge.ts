import { bridgeLimits, bridgeVersion, isObject } from '@paperstack/limits';
import type { components } from '@/lib/api/schema.gen';
import type { ScreenAnswer, ScreenRequest } from '@/plugin-screen-api';
import type { SectionCallOutcome, SectionDocument, SectionPerson } from '@/plugin-ui';
import type { Action } from '@/signed-in';

// Our page's half of the message bridge (ADR 0106): private to PaperStack, never a documented
// protocol, as both halves ship with the same PaperStack (the frame's half is the frame starter
// code). The frame says "ready" with its one-time code and bridge version; our page accepts it
// only from that exact frame with the right code and hands it a private `MessageChannel` port.
// Everything else goes over that port only. Every message's shape is checked, and a bad one is
// dropped and logged under the plugin's name.
//
// The frame may ask our page for nothing but `call`, `refresh`, `resize`, `toast`, `copy` (text our
// page puts on the clipboard, as the frame has no clipboard rights, ADR 0120) and `api` (sent to
// the api as the person looking, through the plugin, ADR 0091). Every message it sends is at most
// 64 KB; at most 20 of its `call` and `api` requests wait at once and each waits at most 30
// seconds; at most 3 toasts are drawn in 10 seconds, a copy counting as one, the rest dropped. Its
// starter code also answers our page's `ping` with `pong` and reports a crash with `crashed`. An
// answer saying the plugin is off or gone means it was turned off; once the bridge closes, every
// request still waiting fails at once as turned off.

/** How long a request of the frame waits for its answer before it fails as timed out, in ms. */
const requestWaitMs = 30_000;

/** At most `most` toasts (or copies) of one frame are drawn in `perMs` ms; the rest are dropped. */
const toastLimit = { most: 3, perMs: 10_000 } as const;

/** Why our page answered a request of the frame with a failure it made itself. */
type BridgeFailureCode = 'request_too_large' | 'too_busy' | 'timed_out' | 'turned_off';

const bridgeFailures: Record<BridgeFailureCode, string> = {
  request_too_large: `The request is larger than ${String(bridgeLimits.mostRequestBytes / 1024)} KB, the most a plugin’s screen may send.`,
  too_busy: `Too busy: ${String(bridgeLimits.mostWaiting)} requests of this screen are waiting already.`,
  timed_out: `Timed out: no answer came within ${String(requestWaitMs / 1000)} seconds.`,
  turned_off: 'Turned off: this plugin was turned off.',
};

/** What an `api` request of the frame came to: the api's whole response, or why there is none. */
export type ApiOutcome =
  | ({ readonly ok: true } & ScreenAnswer)
  | { readonly ok: false; readonly code: string; readonly message: string };

/** What our page answers a request of the frame with. */
type Outcome = SectionCallOutcome | ApiOutcome;

/** The api's codes for a plugin that is off or gone: what a turned-off plugin's requests get. */
const offCodes: ReadonlySet<string> = new Set<components['schemas']['Problem']['code']>([
  'plugin_off',
  'plugin_not_installed',
  'plugin_not_enabled',
]);

/**
 * Whether `outcome` says the plugin is off or gone: a refusal with one of {@link offCodes}, or an
 * api answer whose problem body carries one (as a turned-off plugin's api request gets).
 */
function saysOff(outcome: Outcome): boolean {
  if (!outcome.ok) return offCodes.has(outcome.code);
  if (!('status' in outcome) || outcome.status < 400) return false;
  try {
    const problem: unknown = JSON.parse(new TextDecoder().decode(outcome.body));
    return isObject(problem) && typeof problem.code === 'string' && offCodes.has(problem.code);
  } catch {
    return false;
  }
}

const failure = (code: BridgeFailureCode) => ({
  ok: false as const,
  code,
  message: bridgeFailures[code],
});

/** The light or dark the page shows: never "system", which the frame can't know. */
export type PageTheme = 'light' | 'dark';

/** A section's props as plain data, as they travel to the frame: no document on the settings page. */
interface FrameProps {
  readonly document?: SectionDocument;
  readonly person: SectionPerson;
  readonly plugin: { readonly name: string; readonly version: string };
  /** The actions the person's role holds, which the frame's `can()` answers from. */
  readonly can: readonly Action[];
}

/** What a frame tells our page, as the bridge hears it. */
export interface BridgeHearing {
  /** The frame drew its section, `height` px tall. */
  readonly resized: (height: number) => void;
  /** The frame speaks a bridge version our page doesn't know. */
  readonly unknownVersion: () => void;
  /** The frame runs its plugin's call `name` with `input` (on the open document, if any). */
  readonly call: (name: string, input: unknown) => Promise<SectionCallOutcome>;
  /** The frame sends `request` to the api, as the person looking through its plugin. */
  readonly api: (request: ScreenRequest) => Promise<ApiOutcome>;
  /** The frame asks for the document page to be read again. */
  readonly refresh: () => void;
  /** The frame shows `text` as a toast, of `tone`. */
  readonly toast: (text: string, tone: 'success' | 'error') => void;
  /** The frame puts exactly `text` on the clipboard, which shows its own toast. */
  readonly copy: (text: string) => void;
  /** The frame answered our page's ping. */
  readonly pong: () => void;
  /** The frame's starter code caught an error that broke its section, saying `message`. */
  readonly crashed: (message: string) => void;
  /** A request of the frame was answered that its plugin is off or gone. */
  readonly turnedOff: () => void;
}

/** Our page's end of one frame's bridge. */
export interface PageBridge {
  /** Sends the section props, now if the frame is ready, else once it is. */
  readonly props: (props: FrameProps) => void;
  /** Sends the theme, now if the frame is ready, else once it is. */
  readonly theme: (theme: PageTheme) => void;
  /** Asks the frame whether it still answers: it says `pong` unless it is stuck. */
  readonly ping: () => void;
  /** Fails every request still waiting as turned off, stops listening and closes the port. */
  readonly close: () => void;
}

/** Whether `data` is a well-shaped "ready". */
const isReady = (data: unknown): data is { type: 'ready'; code: string; bridgeVersion: number } =>
  isObject(data) &&
  data.type === 'ready' &&
  typeof data.code === 'string' &&
  typeof data.bridgeVersion === 'number';

/** Whether `data` is a well-shaped `resize`. */
const isResize = (data: unknown): data is { type: 'resize'; height: number } =>
  isObject(data) &&
  data.type === 'resize' &&
  typeof data.height === 'number' &&
  Number.isFinite(data.height) &&
  data.height >= 0;

/** Whether `data` is a well-shaped `call`; whatever plugin or document it names is never read. */
const isCall = (
  data: unknown,
): data is { type: 'call'; id: number; name: string; input?: unknown } =>
  isObject(data) &&
  data.type === 'call' &&
  Number.isSafeInteger(data.id) &&
  typeof data.name === 'string';

/** Whether `value` is an `ArrayBuffer`, from whichever realm it was copied into. */
const isArrayBuffer = (value: unknown): value is ArrayBuffer =>
  Object.prototype.toString.call(value) === '[object ArrayBuffer]';

/** Whether `data` is a well-shaped `api` request: an address, headers and a body or none. */
const isApi = (
  data: unknown,
): data is {
  type: 'api';
  id: number;
  method: string;
  path: string;
  headers?: [string, string][];
  body?: ArrayBuffer | null;
} =>
  isObject(data) &&
  data.type === 'api' &&
  Number.isSafeInteger(data.id) &&
  typeof data.method === 'string' &&
  typeof data.path === 'string' &&
  (data.headers === undefined ||
    (Array.isArray(data.headers) &&
      data.headers.every(
        (header: unknown) =>
          Array.isArray(header) &&
          header.length === 2 &&
          header.every((part: unknown) => typeof part === 'string'),
      ))) &&
  (data.body === undefined || data.body === null || isArrayBuffer(data.body));

/** Whether `data` is a well-shaped `toast`: plain text, done or went wrong. */
const isToast = (
  data: unknown,
): data is { type: 'toast'; text: string; tone?: 'success' | 'error' } =>
  isObject(data) &&
  data.type === 'toast' &&
  typeof data.text === 'string' &&
  (data.tone === undefined || data.tone === 'success' || data.tone === 'error');

/** Whether `data` is a well-shaped `copy`: plain text. */
const isCopy = (data: unknown): data is { type: 'copy'; text: string } =>
  isObject(data) && data.type === 'copy' && typeof data.text === 'string';

/** Whether `data` is a well-shaped `crashed`, saying what broke. */
const isCrashed = (data: unknown): data is { type: 'crashed'; message: string } =>
  isObject(data) && data.type === 'crashed' && typeof data.message === 'string';

/** The request id of `data`, when it is a `call` or `api` request carrying one. */
const requestIdOf = (data: unknown): number | undefined =>
  isObject(data) &&
  (data.type === 'call' || data.type === 'api') &&
  typeof data.id === 'number' &&
  Number.isSafeInteger(data.id)
    ? data.id
    : undefined;

/**
 * How many bytes `data` takes: its JSON text, plus each binary part (such as an `api` request's
 * body) at its own size. A message that can't be JSON counts as too large.
 */
function messageBytes(data: unknown): number {
  let binary = 0;
  try {
    const text = JSON.stringify(data, (_, value: unknown) => {
      if (isArrayBuffer(value) || ArrayBuffer.isView(value)) {
        binary += value.byteLength;
        return null;
      }
      return value;
    });
    return new TextEncoder().encode(text).byteLength + binary;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/** Our page's side of what one frame asks: its waiting requests and its recent toasts. */
function frameAsking(plugin: string, hearing: BridgeHearing, dropped: (data: unknown) => void) {
  // How to settle each request still waiting, failing it at once when the bridge closes.
  const waiting = new Set<(outcome: Outcome) => void>();
  const toastsAt: number[] = [];
  /** Whether one more toast (or copy, which shows one) may be drawn now; counts it if so. */
  const toastAllowed = () => {
    const now = Date.now();
    while (toastsAt[0] !== undefined && toastsAt[0] <= now - toastLimit.perMs) toastsAt.shift();
    if (toastsAt.length >= toastLimit.most) return false;
    toastsAt.push(now);
    return true;
  };
  const hear = (data: unknown, answer: (id: number, outcome: Outcome) => void) => {
    // A `call` or `api` request takes a waiting place until it is answered, times out, or the
    // bridge closes.
    const wait = (id: number, asked: () => Promise<Outcome>) => {
      if (waiting.size >= bridgeLimits.mostWaiting) {
        answer(id, failure('too_busy'));
        return;
      }
      const settle = (outcome: Outcome) => {
        if (!waiting.delete(settle)) return;
        clearTimeout(timer);
        // Read before answering: answering hands an api answer's body over to the frame.
        const off = saysOff(outcome);
        answer(id, outcome);
        if (off) hearing.turnedOff();
      };
      waiting.add(settle);
      const timer = setTimeout(() => {
        settle(failure('timed_out'));
      }, requestWaitMs);
      void asked().then(settle);
    };
    if (messageBytes(data) > bridgeLimits.mostRequestBytes) {
      const id = requestIdOf(data);
      if (id === undefined)
        console.error(`Plugin ${plugin}: its frame sent a message over 64 KB, dropped.`);
      else answer(id, failure('request_too_large'));
      return;
    }
    if (isResize(data)) hearing.resized(data.height);
    else if (isCall(data)) wait(data.id, () => hearing.call(data.name, data.input));
    else if (isApi(data)) {
      const { method, path, headers = [], body = null } = data;
      wait(data.id, () => hearing.api({ method, path, headers, body }));
    } else if (isObject(data) && data.type === 'refresh') hearing.refresh();
    else if (isToast(data)) {
      if (toastAllowed()) hearing.toast(data.text, data.tone ?? 'success');
    } else if (isCopy(data)) {
      if (toastAllowed()) hearing.copy(data.text);
    } else if (isObject(data) && data.type === 'pong') hearing.pong();
    else if (isCrashed(data)) hearing.crashed(data.message);
    else dropped(data);
  };
  return {
    hear,
    /** Fails every request still waiting as turned off. */
    failWaiting: () => {
      for (const settle of [...waiting]) settle(failure('turned_off'));
    },
  };
}

/**
 * Opens our page's half of the bridge to the frame whose window `frame` gives, which was given
 * the one-time `code`, for plugin `plugin`; what the frame says goes to `hearing`.
 */
export function openBridge({
  frame,
  code,
  plugin,
  hearing,
}: {
  frame: () => Window | null;
  code: string;
  plugin: string;
  hearing: BridgeHearing;
}): PageBridge {
  let port: MessagePort | undefined;
  let asked: ReturnType<typeof frameAsking> | undefined;
  let done = false;
  let closed = false;
  const latest: { props?: unknown; theme?: unknown } = {};

  const dropped = (data: unknown) => {
    console.error(`Plugin ${plugin}: its frame sent a badly shaped message, dropped.`, data);
  };
  const send = (
    message:
      { type: 'props'; props: FrameProps } | { type: 'theme'; theme: PageTheme } | { type: 'ping' },
  ) => {
    port?.postMessage(message);
  };

  const onMessage = (event: MessageEvent) => {
    const frameWindow = frame();
    if (done || frameWindow === null || event.source !== frameWindow) return;
    if (!isReady(event.data)) {
      dropped(event.data);
      return;
    }
    if (event.data.code !== code) return;
    done = true;
    window.removeEventListener('message', onMessage);
    // A frame of another bridge version than ours "Couldn't load".
    if (event.data.bridgeVersion !== bridgeVersion) {
      hearing.unknownVersion();
      return;
    }
    const channel = new MessageChannel();
    port = channel.port1;
    const asking = frameAsking(plugin, hearing, dropped);
    asked = asking;
    const answer = (id: number, outcome: Outcome) => {
      if (closed) return;
      port?.postMessage({ type: 'answer', id, outcome });
    };
    port.onmessage = ({ data }: MessageEvent) => {
      asking.hear(data, answer);
    };
    // Sent with target origin '*' on purpose: the sandboxed frame has an opaque origin (no
    // `allow-same-origin`), which no target origin but '*' can name. That is safe because the
    // window it goes to was checked first: `event.source` is this exact frame, and it said our
    // one-time code. Only the port travels this way; everything after goes over that port.
    frameWindow.postMessage({ type: 'port' }, '*', [channel.port2]);
    // The theme first, so the section's first draw is already in the page's colours.
    if (latest.theme) port.postMessage(latest.theme);
    if (latest.props) port.postMessage(latest.props);
  };
  window.addEventListener('message', onMessage);

  return {
    props: (props) => {
      latest.props = { type: 'props', props };
      send({ type: 'props', props });
    },
    theme: (theme) => {
      latest.theme = { type: 'theme', theme };
      send({ type: 'theme', theme });
    },
    ping: () => {
      send({ type: 'ping' });
    },
    close: () => {
      asked?.failWaiting();
      done = true;
      closed = true;
      window.removeEventListener('message', onMessage);
      port?.close();
    },
  };
}

/** The fewest and most px a sandboxed section's frame is tall on a desktop. */
const frameHeights = { least: 40, most: 640 } as const;

/** On a phone, the share of the panel's visible content height a frame may take, and its floor. */
const phoneCap = { share: 0.6, least: 160 } as const;

/**
 * The most px a frame may be tall: 640 on a desktop; on a phone (`phone`) the smaller of 640 and
 * 60% of the panel's visible content height `panelHeight`, never below 160.
 */
export function frameCap(phone: boolean, panelHeight: number): number {
  if (!phone) return frameHeights.most;
  return Math.max(phoneCap.least, Math.min(frameHeights.most, phoneCap.share * panelHeight));
}

/** How tall a frame is, in px, for `content` px of content under `cap`: its content, kept in bounds. */
export function frameHeight(content: number, cap: number): number {
  return Math.round(Math.min(cap, Math.max(frameHeights.least, Math.ceil(content))));
}

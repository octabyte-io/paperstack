import { fileAnswerTo, jsonAnswerTo, type Fetch } from './answer.js';
import { paginate, type Paginate } from './paginate.js';
import type { Answer, CallOptions, RequestRest, Route } from './route-types.js';
import { resourcesOf, type ResourceCall, type Resources } from './resources.js';
import { fileAnswers, routes } from './routes.gen.js';
import { sentBodyOf } from './upload-body.js';

/** How a client is made. */
export interface PaperStackOptions {
  /** The install's address, such as `https://dms.example.com`. */
  url: string | URL;
  /**
   * An access token, sent as `Authorization: Bearer <token>` on every call. Left out, no
   * `Authorization` header is sent, so a same-site browser's own session cookie applies. A
   * function is asked for the token as each call starts, so a token that changes (such as one
   * renewed before it runs out) is swapped in without making a new client.
   */
  token?: string | (() => string);
  /** Used instead of the global `fetch`, for example in tests. */
  fetch?: Fetch;
  /**
   * Stops every call of the client once it fires, unless a call is given a signal of its own.
   */
  signal?: AbortSignal;
}

const answersFile = new Set<string>(fileAnswers);

/** A call's arguments as `request` reads them, unchecked: the route's types already checked them. */
interface UncheckedArgs {
  path?: Record<string, string | number>;
  query?: Record<string, string | number | boolean | readonly (string | number)[] | undefined>;
  body?: unknown;
}

function baseOf(url: string | URL): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new TypeError(`PaperStack: url ${String(url)} is not a URL`);
  }
  return parsed.href.replace(/\/+$/, '');
}

function fillPath(route: string, path: string, values: UncheckedArgs['path'] = {}): string {
  return path.replace(/\{([^}]+)\}/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) throw new TypeError(`${route}: path.${name} is missing`);
    return encodeURIComponent(String(value));
  });
}

/** The query string, `?a=1&tag=x&tag=y` (a list repeats its name), or nothing when empty. */
function queryOf(query: UncheckedArgs['query'] = {}): string {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) search.append(name, String(item));
  }
  const text = search.toString();
  return text === '' ? '' : `?${text}`;
}

/** The client without its resource methods, which the constructor adds from the route table. */
export class Client {
  readonly #base: string;
  readonly #token: string | (() => string) | undefined;
  readonly #fetch: Fetch;
  readonly #signal: AbortSignal | undefined;

  /**
   * Every item of a list across pages, such as
   * `for await (const doc of ps.paginate(ps.documents.list, { query: { folder } }))`;
   * `ps.paginate.pages(...)` gives each page's `items` instead.
   */
  readonly paginate: Paginate = paginate;

  constructor(options: PaperStackOptions) {
    if (options.token === '') {
      throw new TypeError('PaperStack: token is empty; leave it out to call without one');
    }
    this.#base = baseOf(options.url);
    this.#token = options.token;
    this.#fetch = options.fetch ?? ((request) => fetch(request));
    this.#signal = options.signal;
    Object.assign(this, resourcesOf(this.request.bind(this) as ResourceCall));
  }

  /**
   * Calls a public endpoint by its route, such as
   * `ps.request('GET /api/v1/documents/{id}', { path: { id } })`, and resolves to its answer body.
   */
  async request<R extends Route>(route: R, ...rest: RequestRest<R>): Promise<Answer<R>> {
    const [args = {}, options = {}] = rest as [UncheckedArgs?, CallOptions?];
    if (!Object.hasOwn(routes, route)) {
      throw new TypeError(`PaperStack: ${route} is not a public route`);
    }
    const [method = '', path = ''] = route.split(' ');
    const signal = options.signal ?? this.#signal ?? null;
    signal?.throwIfAborted();
    const token = typeof this.#token === 'function' ? this.#token() : this.#token;
    if (token === '') throw new TypeError('PaperStack: token is empty');
    const { headers: bodyHeaders, ...body } = sentBodyOf(args.body, signal);
    const isFile = answersFile.has(route);
    // A file answer comes in its own type; a refusal of it is still JSON.
    const accept = isFile ? '*/*' : 'application/json';
    const headers = new Headers({ accept, ...bodyHeaders });
    if (token !== undefined) headers.set('authorization', `Bearer ${token}`);
    const request = new Request(
      this.#base + fillPath(route, path, args.path) + queryOf(args.query),
      { method, headers, signal, ...body },
    );
    const answer = isFile ? fileAnswerTo(request, this.#fetch) : jsonAnswerTo(request, this.#fetch);
    return (await answer) as Answer<R>;
  }
}

/**
 * A client of one PaperStack install: `ps.request(route, ...)`, a resource method per public
 * endpoint grouped by API area, such as `ps.documents.list(...)` and `ps.documents.addTag(...)`, and
 * `ps.paginate(...)` to read a whole list.
 */
export type PaperStack = Client & Resources;
export const PaperStack = Client as new (options: PaperStackOptions) => PaperStack;

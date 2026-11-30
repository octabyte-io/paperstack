import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

/** The few parts of a jsdom page this test reads (jsdom's own types bring the DOM's into the api). */
interface PageElement {
  readonly textContent: string | null;
  readonly hidden: boolean;
  value: string;
  readonly classList: { contains(name: string): boolean };
  click(): void;
  dispatchEvent(event: object): boolean;
}

interface PageWindow {
  readonly document: {
    readonly documentElement: PageElement;
    getElementById(id: string): PageElement | null;
    querySelector(selector: string): PageElement | null;
  };
  readonly localStorage: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
  };
  readonly Event: new (type: string) => object;
  eval(source: string): unknown;
}

const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
  JSDOM: new (
    html: string,
    options: { url: string; runScripts: 'outside-only' },
  ) => { window: PageWindow };
};

/** The page and its script, exactly as the api serves them. */
const pageFolder = new URL('../../docs-page/', import.meta.url);
const html = readFileSync(new URL('index.html', pageFolder), 'utf8');
const script = readFileSync(new URL('docs.js', pageFolder), 'utf8');
const origin = 'https://paperstack.example.com';

interface ScalarConfiguration {
  forceDarkModeState: 'light' | 'dark';
  authentication: { securitySchemes: { accessToken: { token: string } } };
  customFetch: (input: string, init?: RequestInit) => Promise<Response>;
}

const problem = (status: number, code: string, title: string, detail: string, headers = {}) =>
  new Response(JSON.stringify({ type: 'about:blank', title, status, detail, code }), {
    status,
    headers: { 'content-type': 'application/problem+json', ...headers },
  });

const me = () =>
  Response.json({ user: { name: 'Sara Khan' }, organization: { name: 'Acme GmbH' } });

/**
 * Opens the page in a browser-like DOM, with Scalar and the network stood in for: `answer` says
 * what each call gets back. Returns the page, every call it sent and the latest Scalar settings.
 */
async function openPage(options: { answer?: (request: Request) => Response; theme?: string } = {}) {
  const dom = new JSDOM(html, { url: `${origin}/api/docs`, runScripts: 'outside-only' });
  const { window } = dom;
  if (options.theme) window.localStorage.setItem('ps-theme', options.theme);
  const sent: Request[] = [];
  const settings: ScalarConfiguration[] = [];
  const answer = options.answer ?? (() => Response.json({}));
  Object.assign(window, {
    Request,
    Headers,
    matchMedia: () => ({ matches: false, addEventListener: vi.fn() }),
    fetch: (input: string | Request, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(new URL(input, origin), init);
      sent.push(request);
      if (request.url.endsWith('/api/docs/error-codes.json')) {
        return Promise.resolve(
          Response.json({
            invalid_token: { status: 401, meaning: "The access token isn't valid." },
            rate_limited: { status: 429, meaning: 'Too many calls in a short time.' },
          }),
        );
      }
      return Promise.resolve(answer(request));
    },
    Scalar: {
      createApiReference: (_element: string, configuration: ScalarConfiguration) => {
        settings.push(configuration);
        return { updateConfiguration: (next: ScalarConfiguration) => settings.push(next) };
      },
    },
  });
  window.eval(script);
  // Scalar is mounted once the page has loaded, as in a browser.
  await vi.waitFor(() => {
    expect(settings).not.toHaveLength(0);
  });
  const scalar = () => settings.at(-1) as ScalarConfiguration;
  const typeToken = async (token: string) => {
    const box = window.document.getElementById('token');
    if (!box) throw new Error('The page has no token box.');
    box.value = token;
    box.dispatchEvent(new window.Event('input'));
    await vi.waitFor(() => {
      expect(scalar().authentication.securitySchemes.accessToken.token).toBe(token.trim());
    });
  };
  return { window, document: window.document, sent, scalar, typeToken };
}

/** "Try it": Scalar sends a call through the page, as it does with a blank auth box. */
const tryIt = (page: Awaited<ReturnType<typeof openPage>>) =>
  page.scalar().customFetch(`${origin}/api/v1/documents`, {
    headers: { authorization: 'Bearer ', cookie: 'paperstack_session=mine' },
  });

describe('the API docs page', () => {
  it('sends no Authorization header and no cookie while the token box is blank', async () => {
    const page = await openPage();

    await tryIt(page);

    const call = page.sent.at(-1);
    expect(call?.headers.has('authorization')).toBe(false);
    expect(call?.credentials).toBe('omit');
  });

  it('shows whose token it is and sends it with every call', async () => {
    const page = await openPage({
      answer: (request) => (request.url.endsWith('/api/v1/me') ? me() : Response.json({})),
    });

    await page.typeToken('  pst_good  ');

    const status = page.document.getElementById('token-status');
    await vi.waitFor(() => {
      expect(status?.textContent).toBe('✓ Sara Khan · Acme GmbH');
    });
    const check = page.sent.find((request) => request.url.endsWith('/api/v1/me'));
    expect(check?.headers.get('authorization')).toBe('Bearer pst_good');
    expect(check?.credentials).toBe('omit');
    await tryIt(page);
    expect(page.sent.at(-1)?.headers.get('authorization')).toBe('Bearer pst_good');
    expect(page.sent.at(-1)?.credentials).toBe('omit');
  });

  it('shows the refusal when the token is not valid', async () => {
    const page = await openPage({
      answer: () => problem(401, 'invalid_token', 'Unauthorized', 'The access token is not valid.'),
    });

    await page.typeToken('pst_bad');

    await vi.waitFor(() => {
      expect(page.document.getElementById('token-status')?.textContent).toBe('✕ 401 invalid_token');
    });
  });

  it('shows a refusal as the red card with its Errors-table line', async () => {
    const page = await openPage({
      answer: () => problem(401, 'invalid_token', 'Unauthorized', 'The access token is not valid.'),
    });

    const response = await tryIt(page);

    expect(response.status).toBe(401);
    const card = page.document.getElementById('refusal');
    await vi.waitFor(() => {
      expect(card?.hidden).toBe(false);
    });
    expect(card?.textContent).toContain('Unauthorized');
    expect(card?.textContent).toContain('401 invalid_token');
    expect(card?.textContent).toContain('The access token is not valid.');
    expect(card?.textContent).toContain("invalid_token · 401 · The access token isn't valid.");
  });

  it('says when to try again after a 429', async () => {
    const page = await openPage({
      answer: () =>
        problem(429, 'rate_limited', 'Too Many Requests', 'Slow down.', { 'retry-after': '12' }),
    });

    await tryIt(page);

    await vi.waitFor(() => {
      expect(page.document.getElementById('refusal')?.textContent).toContain('Try again in 12 s');
    });
  });

  it('hides the card after an answer that is not a refusal', async () => {
    let refuse = true;
    const page = await openPage({
      answer: () => (refuse ? problem(404, 'not_found', 'Not Found', 'Nothing here.') : me()),
    });
    await tryIt(page);
    const card = page.document.getElementById('refusal');
    await vi.waitFor(() => {
      expect(card?.hidden).toBe(false);
    });

    refuse = false;
    await tryIt(page);

    await vi.waitFor(() => {
      expect(card?.hidden).toBe(true);
    });
  });

  it("follows the app's ps-theme setting, and the switch changes it", async () => {
    const page = await openPage({ theme: 'dark' });
    const root = page.document.documentElement;

    expect(root.classList.contains('dark')).toBe(true);
    expect(page.scalar().forceDarkModeState).toBe('dark');
    expect(page.document.querySelector('[aria-pressed="true"]')?.textContent).toBe('Dark');

    page.document.querySelector('[data-theme-choice="light"]')?.click();

    expect(root.classList.contains('dark')).toBe(false);
    expect(page.scalar().forceDarkModeState).toBe('light');
    expect(page.window.localStorage.getItem('ps-theme')).toBe('light');
  });

  it('follows the system when the setting says so', async () => {
    const page = await openPage({ theme: 'system' });

    expect(page.document.documentElement.classList.contains('dark')).toBe(false);
    expect(page.document.querySelector('[aria-pressed="true"]')?.textContent).toBe('System');
  });
});

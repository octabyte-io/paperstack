// The API docs page's own script, served as it is: puts the app's theme on the page, runs the token
// bar, and mounts Scalar so that every "Test Request" sends the bar's token (or no `Authorization`
// header at all) and never a cookie, with a red card for each refusal. Kept thin on purpose: Scalar
// draws the docs, its search and its request window.
/* global window, document, fetch, setTimeout, clearTimeout */

/** @typedef {'light' | 'dark' | 'system'} ThemeChoice */
/** @typedef {{ status: number, meaning: string }} ErrorCodeLine */
/**
 * @typedef {{ title?: string, status?: number, detail?: string, code?: string }} Problem
 * @typedef {{ user?: { name?: string }, organization?: { name?: string } }} Me
 * @typedef {{ updateConfiguration(configuration: object): void }} ScalarReference
 * @typedef {{ createApiReference(element: string, configuration: object): ScalarReference }} Scalar
 */

// The app's own theme setting (`readTheme` in packages/ui): the docs share its origin and storage.
const themeKey = 'ps-theme';
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

/** @returns {ThemeChoice} */
function readTheme() {
  try {
    const stored = window.localStorage.getItem(themeKey);
    return stored === 'light' || stored === 'dark' ? stored : 'system';
  } catch {
    return 'system';
  }
}

let theme = readTheme();
/** The bar's access token, trimmed; empty when the box is blank. */
let token = '';
/** @type {ScalarReference | undefined} */
let reference;
/** @type {Promise<Record<string, ErrorCodeLine>> | undefined} */
let errorCodes;

const isDark = () => theme === 'dark' || (theme === 'system' && darkQuery.matches);

/**
 * Sends one call the way "try it" must: the bar's token or no `Authorization`, and no cookie.
 * @param {RequestInfo | URL} input @param {RequestInit} [init]
 */
async function sendWithToken(input, init) {
  const request = new Request(input, init);
  const headers = new Headers(request.headers);
  if (token) headers.set('authorization', `Bearer ${token}`);
  else headers.delete('authorization');
  const response = await fetch(new Request(request, { headers, credentials: 'omit' }));
  void showRefusal(response.clone());
  return response;
}

/** Scalar's settings: nothing loaded from outside the install, the theme and token from the bar. */
function scalarConfiguration() {
  return {
    url: '/api/v1/openapi.json',
    layout: 'classic',
    withDefaultFonts: false,
    agent: { disabled: true },
    telemetry: false,
    showDeveloperTools: 'never',
    hideDarkModeToggle: true,
    forceDarkModeState: isDark() ? 'dark' : 'light',
    authentication: {
      preferredSecurityScheme: 'accessToken',
      securitySchemes: { accessToken: { token } },
    },
    customFetch: sendWithToken,
  };
}

/** Puts the theme on the page, the switch and Scalar. */
function applyTheme() {
  const dark = isDark();
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  for (const button of document.querySelectorAll('[data-theme-choice]')) {
    button.setAttribute('aria-pressed', String(button.getAttribute('data-theme-choice') === theme));
  }
  reference?.updateConfiguration(scalarConfiguration());
}

/** @param {Response} response @returns {Promise<unknown>} */
function readJson(response) {
  return response.json();
}

/** @param {string} id */
function element(id) {
  const found = document.getElementById(id);
  if (!found) throw new Error(`The page has no #${id}.`);
  return found;
}

/**
 * Appends a child element with its text.
 * @param {HTMLElement} parent @param {string} tag @param {string} className @param {string} text
 */
function add(parent, tag, className, text) {
  const child = document.createElement(tag);
  child.className = className;
  child.textContent = text;
  parent.append(child);
  return child;
}

/** @returns {Promise<Record<string, ErrorCodeLine>>} */
function loadErrorCodes() {
  errorCodes ??= fetch('/api/docs/error-codes.json', { credentials: 'omit' })
    .then(readJson)
    .then((table) => /** @type {Record<string, ErrorCodeLine>} */ (table))
    .catch(() => ({}));
  return errorCodes;
}

/**
 * Shows a problem-details answer as the red card beside Scalar's raw answer, or hides the card
 * after any other answer.
 * @param {Response} response
 */
async function showRefusal(response) {
  const card = element('refusal');
  if (!(response.headers.get('content-type') ?? '').startsWith('application/problem+json')) {
    card.hidden = true;
    return;
  }
  const problem = /** @type {Problem} */ (await readJson(response));
  const line = problem.code ? (await loadErrorCodes())[problem.code] : undefined;
  card.replaceChildren();
  const head = add(card, 'div', 'refusal-head', '');
  add(head, 'strong', 'refusal-title', problem.title ?? 'Refused');
  const close = add(head, 'button', 'refusal-close', '×');
  close.setAttribute('aria-label', 'Close');
  close.addEventListener('click', () => (card.hidden = true));
  add(card, 'code', 'refusal-code', `${String(response.status)} ${problem.code ?? ''}`);
  if (problem.detail) add(card, 'p', 'refusal-detail', problem.detail);
  if (line && problem.code) {
    const row = add(card, 'p', 'refusal-line', 'Errors table: ');
    add(row, 'code', '', problem.code);
    row.append(` · ${String(line.status)} · ${line.meaning}`);
  }
  const wait = response.headers.get('retry-after');
  if (response.status === 429 && wait) add(card, 'p', 'refusal-wait', `Try again in ${wait} s`);
  add(card, 'p', 'refusal-raw', 'The raw answer is in the response panel.');
  card.hidden = false;
}

let check = 0;

/** Asks `GET /api/v1/me` whose the bar's token is, and says so beside the box. */
async function checkToken() {
  const mine = ++check;
  const status = element('token-status');
  /** @param {string} text @param {string} state */
  const say = (text, state) => {
    if (mine !== check) return;
    status.textContent = text;
    status.setAttribute('data-state', state);
  };
  say(token ? 'Checking…' : '', token ? 'checking' : 'blank');
  if (!token) return;
  try {
    const response = await fetch('/api/v1/me', {
      headers: { authorization: `Bearer ${token}` },
      credentials: 'omit',
    });
    const answer = /** @type {Me & Problem} */ (await readJson(response));
    if (response.ok) say(`✓ ${answer.user?.name ?? ''} · ${answer.organization?.name ?? ''}`, 'ok');
    else say(`✕ ${String(response.status)} ${answer.code ?? ''}`, 'refused');
  } catch {
    say('✕ The api did not answer', 'refused');
  }
}

/** Takes the box's token into Scalar and checks it, a moment after the last keystroke. */
function watchTokenBox() {
  const box = /** @type {HTMLInputElement} */ (element('token'));
  // The box sits in a form only so browsers treat it as a secret field; nothing is ever submitted.
  element('token-form').addEventListener('submit', (event) => {
    event.preventDefault();
  });
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let pending;
  box.addEventListener('input', () => {
    clearTimeout(pending);
    pending = setTimeout(() => {
      token = box.value.trim();
      reference?.updateConfiguration(scalarConfiguration());
      void checkToken();
    }, 300);
  });
}

function watchThemeSwitch() {
  for (const button of document.querySelectorAll('[data-theme-choice]')) {
    button.addEventListener('click', () => {
      const choice = button.getAttribute('data-theme-choice');
      theme = choice === 'light' || choice === 'dark' ? choice : 'system';
      try {
        window.localStorage.setItem(themeKey, theme);
      } catch {
        // Storage blocked (private mode): the choice still applies until the page reloads.
      }
      applyTheme();
    });
  }
  // The app changed the setting in another tab, or the system switched light and dark.
  window.addEventListener('storage', (event) => {
    if (event.key !== themeKey) return;
    theme = readTheme();
    applyTheme();
  });
  darkQuery.addEventListener('change', applyTheme);
}

/** Mounts Scalar (its deferred script has run by now) and starts the bar. */
function start() {
  const scalar = /** @type {{ Scalar?: Scalar }} */ (/** @type {unknown} */ (window)).Scalar;
  reference = scalar?.createApiReference('#reference', scalarConfiguration());
  applyTheme();
  watchTokenBox();
  watchThemeSwitch();
}

applyTheme();
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
else start();

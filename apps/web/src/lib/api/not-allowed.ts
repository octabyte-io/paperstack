import type { Middleware } from 'openapi-fetch';
import { isProblem, reactToProblem } from './problem-answer';

/** How the page soft-refreshes its server data. */
interface RefreshingPage {
  refresh: () => void;
}

/** The open page's router refresh, once the app frame has handed it over (see `SoftRefresh`). */
let routerRefresh: (() => void) | undefined;

/** Hands over (or, with `undefined`, takes back) the open page's router refresh. */
export function setRouterRefresh(refresh: (() => void) | undefined): void {
  routerRefresh = refresh;
}

const browserPage: RefreshingPage = {
  refresh: () => routerRefresh?.(),
};

/**
 * Whether an api answer (`status` and its parsed `body`) says the signed-in role doesn't allow the
 * call (`403 not_allowed`). Any other refusal, such as `owner_protected`, `own_role` or
 * `own_membership`, is not.
 */
export function isNotAllowed(status: number | undefined, body: unknown): boolean {
  return isProblem(status, body, 403, 'not_allowed');
}

/**
 * Whether an api answer says the person's level in the folder doesn't allow the call (`403
 * level_too_low`): it was lowered while the page was open. Handled like {@link isNotAllowed}.
 */
export function isLevelTooLow(status: number | undefined, body: unknown): boolean {
  return isProblem(status, body, 403, 'level_too_low');
}

/**
 * Soft-refreshes the page's server data (no full reload, typed input kept) once the role or a
 * folder's level changed while the page was open ({@link isNotAllowed}, {@link isLevelTooLow}), so
 * it stops offering what the user can't do. The caller still shows the message where that action
 * shows its errors.
 */
export function refreshPage(page: RefreshingPage = browserPage): void {
  page.refresh();
}

/**
 * Part of the shared browser-side api client: when any call answers `403 not_allowed` or `403
 * level_too_low`, the page soft-refreshes its server data. The answer still reaches the caller.
 */
export function refreshPageWhenNotAllowed(page: RefreshingPage = browserPage): Middleware {
  return reactToProblem(403, ['not_allowed', 'level_too_low'], () => {
    refreshPage(page);
  });
}

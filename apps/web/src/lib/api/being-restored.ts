import type { Middleware } from 'openapi-fetch';
import { isProblem, reactToProblem } from './problem-answer';

/** Loads the page shown in the browser again. */
export function reloadPage(): void {
  window.location.reload();
}

/** How the page loads itself again; the real page's by default. */
interface ReloadingPage {
  reload: () => void;
}

const browserPage: ReloadingPage = { reload: reloadPage };

/** Whether an api answer (`status` and its parsed `body`) says PaperStack is being restored. */
export function isBeingRestored(status: number | undefined, body: unknown): boolean {
  return isProblem(status, body, 503, 'being_restored');
}

/**
 * Part of the shared browser-side api client: when any call answers `503 being_restored`, the
 * whole page loads again, so the page gate shows the being-restored page in its place (the
 * address kept), which comes back to it once the restore is done.
 */
export function reloadWhenBeingRestored(page: ReloadingPage = browserPage): Middleware {
  return reactToProblem(503, 'being_restored', () => {
    page.reload();
  });
}

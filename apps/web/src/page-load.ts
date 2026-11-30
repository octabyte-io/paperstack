import { rateLimitMet } from './lib/api/rate-limited';

/** Why a page's data could not be loaded: the session ended, the role may not see it, or anything else. */
export type LoadRefusal = 'signed-out' | 'not-allowed' | 'failed';

/** What a page that needs an action has to show: its data, or why there is none. */
export type PageLoad<Data> = { kind: 'loaded'; data: Data } | { kind: LoadRefusal };

/**
 * A page's data, asked for with `load()` only when the signed-in role may open the page
 * (`allowed`, from `can()`); otherwise `not-allowed` without asking the api. The api has the last
 * word: a role changed meanwhile comes back `not-allowed` too, so the page branches the same way.
 */
export async function loadIfAllowed<Data extends object>(
  allowed: boolean,
  load: () => Promise<Data | LoadRefusal>,
): Promise<PageLoad<Data>> {
  if (!allowed) return { kind: 'not-allowed' };
  const result = await load();
  return typeof result === 'string' ? { kind: result } : { kind: 'loaded', data: result };
}

/**
 * What a page says, under the title of what could not be loaded, when its data could not be
 * loaded: the shared "Too many requests" message with its wait when the api's flood limit refused
 * one of the page's calls, else that the server didn't answer as expected. Server components only.
 */
export function pageLoadFailedText(): string {
  return (
    rateLimitMet() ?? "PaperStack's server didn't answer as expected. Reload the page to try again."
  );
}

import { askAsVisitor } from '@/ask-as-visitor';
import { quickCheck } from '@/lib/api/client';
import type { SignedIn } from '@/signed-in';

/**
 * Who opens the open status page, which the page gate lets through without asking the api: asked
 * of the api here, quickly, as the visitor. Nobody when they are signed out, or when the api (or
 * its database) can't say, so the page still works while either is down.
 */
export async function whoIsLooking(): Promise<SignedIn | undefined> {
  const me = await askAsVisitor((api, init) =>
    api.GET('/api/v1/me', { ...init, signal: quickCheck().signal }),
  );
  return typeof me === 'string' ? undefined : me;
}

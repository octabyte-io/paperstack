import { coreLicenseText } from '@/core-license-text';

// Built once with the app: the core license's text never changes while it runs.
export const dynamic = 'force-static';

/** The core license's full text, open to anyone (the page gate lets top-level files through). */
export async function GET(): Promise<Response> {
  return new Response(await coreLicenseText(), {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}

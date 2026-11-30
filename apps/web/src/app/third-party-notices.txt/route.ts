import { readFile } from 'node:fs/promises';
import path from 'node:path';

// Read at each request, not at build: the image build writes the notices after `next build`.
export const dynamic = 'force-dynamic';

/**
 * Where the image build wrote the web app's third-party notices (ADR 0155): the standalone output's
 * root, the image's /app, two folders up from `apps/web`, where the server runs. Never committed, so a
 * checkout has none.
 */
const noticesFile = () => path.join(process.cwd(), '../../THIRD-PARTY-NOTICES.txt');

/**
 * The license texts and notices of the outside software the web image ships, open to anyone (the page
 * gate lets top-level files through): browsers get bundled code before anyone signs in. `404` while
 * there is no file.
 */
export async function GET(): Promise<Response> {
  const headers = {
    'content-type': 'text/plain; charset=utf-8',
    'x-content-type-options': 'nosniff',
  };
  try {
    return new Response(await readFile(noticesFile()), { headers });
  } catch {
    return new Response(
      'This install has no third-party notices: only an image build writes them.\n',
      {
        status: 404,
        headers,
      },
    );
  }
}

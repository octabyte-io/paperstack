// The checks `pnpm upgrade-check` (scripts/upgrade-check.ts) runs once the install has switched to today's
// images, beyond the snapshot (scripts/upgrade-check-snapshot.ts): the api's log shows the upgrade ran; each
// person keeps their role and the Viewer still can't upload; the document limited to the Member and the private
// folder stay hidden from the Viewer; the kept token still works with only its scope and the revoked one is
// refused; the AI API key stays locked and unlocks with the same secrets key; search still finds words OCR and
// the text reader found; a new PDF is tagged by Auto-tag and gets a thumbnail. Last, read with psql in the
// postgres container (and the thumbnail files where the api keeps them): no file text and no thumbnail of the
// versions from before was made again.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { invoicePdf, realPdf } from '@paperstack/config/test-files';

import { isFoundByText } from './smoke-file-texts.ts';
import { expectEqual, get, signIn, step, uploadFile, webUrl } from './smoke-http.ts';
import { storageFolder, rootDir } from './smoke-compose.ts';
import { type Filled, member, owner, type Person, viewer } from './upgrade-check-fill.ts';
import { upgradeLogProblems } from './upgrade-check-plan.ts';
import type { Install } from './upgrade-check-stack.ts';

/** What the install holds before the switch that must be exactly the same after it. */
export interface Kept {
  /** Each version's saved text (file and plugin rows): version id, source, plugin, when it was saved. */
  texts: string[];
  /** Each version's thumbnail: version id, then when its file was written and its SHA-256. */
  thumbnails: string[];
  /** The AI API key as the database keeps it, locked. */
  lockedApiKey: string;
  /** How many of today's core migrations the database had not run yet. */
  pendingMigrations: number;
}

/** The locked AI API key, as the database keeps it. */
const lockedApiKey = (install: Install) =>
  install
    .databaseRows(
      `select s.value from plugin_secrets s join installed_plugins p on p.id = s.installed_plugin_id
     where p.name = 'ai' and s.key = 'apiKey'`,
    )
    .join('\n');

/** Each version's saved texts, one line each, sorted. */
const savedTexts = (install: Install) =>
  install.databaseRows(
    `select version_id || ' ' || source || ' ' || plugin_name || ' ' || created_at::text
     from document_version_texts order by 1`,
  );

/** Each version's thumbnail, one line each, sorted: its id, then its file's write time and SHA-256. */
function thumbnails(install: Install): string[] {
  const rows = install.databaseRows(
    `select id || ' ' || thumbnail_key from document_versions where thumbnail_key is not null order by 1`,
  );
  return rows.map((row) => {
    const [versionId = '', key = ''] = row.split(' ');
    const file = join(storageFolder, key);
    const [written = '', summed = ''] = install
      .inApi(['sh', '-c', 'stat -c %y "$1" && sha256sum "$1"', '-', file])
      .split('\n');
    return `${versionId} ${written} ${summed.split(' ')[0] ?? ''}`;
  });
}

/** How many of today's core migrations (apps/api/drizzle) the database has not run. */
async function pendingMigrations(install: Install): Promise<number> {
  const journal = JSON.parse(
    await readFile(join(rootDir, 'apps/api/drizzle/meta/_journal.json'), 'utf8'),
  ) as { entries: { when: number }[] };
  const ran = new Set(install.databaseRows('select created_at from drizzle.__drizzle_migrations'));
  return journal.entries.filter(({ when }) => !ran.has(String(when))).length;
}

/** Reads, before the switch, what must be exactly the same after it, in `install`. */
export async function keptBeforeSwitch(install: Install): Promise<Kept> {
  const kept = {
    texts: savedTexts(install),
    thumbnails: thumbnails(install),
    lockedApiKey: lockedApiKey(install),
    pendingMigrations: await pendingMigrations(install),
  };
  expectEqual(kept.lockedApiKey.startsWith('v1.'), true, 'the AI API key is kept locked');
  return kept;
}

/** `GET <path>` through the web port with only the Bearer header: its status and error code. */
async function withToken(
  token: string,
  path: string,
  method = 'GET',
): Promise<{ status: number; code: unknown }> {
  const response = await fetch(`${webUrl}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(method === 'GET' ? {} : { 'content-type': 'application/json' }),
    },
    ...(method === 'GET' ? {} : { body: JSON.stringify({ name: 'Token tag', color: 'red' }) }),
    signal: AbortSignal.timeout(5000),
  });
  const body = (await response.json()) as { code?: unknown };
  return { status: response.status, code: body.code };
}

/** The role `cookie`'s holder has, as `/me` answers it. */
async function roleOf(cookie: string): Promise<string> {
  const answer = await get('/api/v1/me', cookie);
  expectEqual(answer.status, 200, 'GET /api/v1/me status');
  return (JSON.parse(answer.body) as { membership: { role: string } }).membership.role;
}

/** The titles of the documents `cookie`'s holder sees, and the names of the folders. */
async function seenBy(cookie: string): Promise<{ documents: string[]; folders: string[] }> {
  const documents = await get('/api/v1/documents?limit=100', cookie);
  const folders = await get('/api/v1/folders', cookie);
  expectEqual([documents.status, folders.status], [200, 200], 'list statuses');
  const ids = (body: string) => (JSON.parse(body) as { items: { id: string }[] }).items;
  return {
    documents: ids(documents.body).map(({ id }) => id),
    folders: (JSON.parse(folders.body) as { items: { name: string }[] }).items.map(
      ({ name }) => name,
    ),
  };
}

/**
 * Runs every check after the switch on what `filled` made in `install`, comparing with `kept`, for PaperStack
 * `own`.
 */
export async function afterSwitchChecks(
  install: Install,
  filled: Filled,
  kept: Kept,
  own: string,
): Promise<void> {
  await step(
    kept.pendingMigrations === 0
      ? 'the api log shows no upgrade of the database: no core migration was pending'
      : `the api log shows the upgrade of the database to ${own} ran: ${String(kept.pendingMigrations)} core migrations were pending`,
    () => {
      const problems = upgradeLogProblems(install.apiLog(), own, kept.pendingMigrations);
      if (problems.length > 0) throw new Error(problems.join('\n'));
    },
  );
  const cookies = await rolesHold();
  await limitedStaysHidden(filled, cookies);
  await tokensHold(filled);
  await secretsStayLocked(install, filled, kept);
  await isFoundByText(cookies.owner, filled.documents.receipt, 'Starbucks', 'the receipt OCR read');
  await isFoundByText(cookies.owner, filled.documents.bill, 'harbourmaster', 'the text PDF');
  await newPdfIsTaggedWithThumbnail(cookies.owner);
  await nothingRemade(install, kept);
}

/** Each person signs in with their password and keeps their role; the Viewer's upload is still refused. */
async function rolesHold(): Promise<{ owner: string; member: string; viewer: string }> {
  const cookies = { owner: '', member: '', viewer: '' };
  await step('the Owner, the Member and the Viewer sign in and keep their roles', async () => {
    const people: [keyof typeof cookies, Person, string][] = [
      ['owner', owner, 'owner'],
      ['member', member, 'member'],
      ['viewer', viewer, 'viewer'],
    ];
    for (const [who, person, role] of people) {
      cookies[who] = await signIn(person.email, person.password);
      expectEqual(await roleOf(cookies[who]), role, `${person.name}'s role`);
    }
  });
  await step('the Viewer’s upload is still refused with 403 not_allowed', async () => {
    const refused = await uploadFile(cookies.viewer, 'viewer.pdf', realPdf(2100));
    expectEqual(
      { status: refused.status, code: refused.code },
      { status: 403, code: 'not_allowed' },
      'upload',
    );
  });
  return cookies;
}

/** The Member still sees the limited document and the private folder; the Viewer sees neither. */
async function limitedStaysHidden(
  filled: Filled,
  cookies: { member: string; viewer: string },
): Promise<void> {
  const { lease, photo } = filled.documents;
  await step(
    'the document limited to the Member stays hidden from the Viewer, as does the private folder',
    async () => {
      const member = await seenBy(cookies.member);
      const viewer = await seenBy(cookies.viewer);
      expectEqual(
        {
          memberSeesLease: member.documents.includes(lease),
          memberSeesPrivate: member.folders.includes('Private'),
          memberSeesPhoto: member.documents.includes(photo),
          viewerSeesLease: viewer.documents.includes(lease),
          viewerSeesPrivate: viewer.folders.includes('Private'),
          viewerSeesPhoto: viewer.documents.includes(photo),
          viewerOpensLease: (await get(`/api/v1/documents/${lease}`, cookies.viewer)).status,
        },
        {
          memberSeesLease: true,
          memberSeesPrivate: true,
          memberSeesPhoto: true,
          viewerSeesLease: false,
          viewerSeesPrivate: false,
          viewerSeesPhoto: false,
          viewerOpensLease: 404,
        },
        'who sees what',
      );
    },
  );
}

/** The kept token lists the documents and nothing more (its one scope); the revoked one gets 401. */
async function tokensHold({ tokens }: Filled): Promise<void> {
  await step(
    'the kept documents:read token still lists the documents and is refused making a tag (403 insufficient_scope)',
    async () => {
      expectEqual(
        {
          lists: (await withToken(tokens.kept, '/api/v1/documents')).status,
          makesTag: await withToken(tokens.kept, '/api/v1/tags', 'POST'),
        },
        { lists: 200, makesTag: { status: 403, code: 'insufficient_scope' } },
        'the kept token',
      );
    },
  );
  await step('the revoked token is still refused with 401 invalid_token', async () => {
    expectEqual(
      await withToken(tokens.revoked, '/api/v1/documents'),
      { status: 401, code: 'invalid_token' },
      'the revoked token',
    );
  });
}

/**
 * The AI API key is locked exactly as before (never the key itself) and unlocks, in the api container, with the
 * secrets key the install keeps in its `.env`, to the key the Owner saved.
 */
async function secretsStayLocked(install: Install, filled: Filled, kept: Kept): Promise<void> {
  await step(
    'the AI API key stays locked as it was, and unlocks with the same secrets key',
    () => {
      const locked = lockedApiKey(install);
      expectEqual(locked, kept.lockedApiKey, 'the locked AI API key');
      if (locked.includes(filled.apiKey))
        throw new Error('The database holds the AI API key unlocked');
      const place = { organizationId: filled.organizationId, plugin: 'ai', key: 'apiKey' };
      const unlocked = install.inApi(
        ['node', '--input-type=module', '--eval', unlockScript],
        JSON.stringify({ locked, place }),
      );
      expectEqual(unlocked === filled.apiKey, true, 'the AI API key unlocks to the key saved');
    },
    0,
  );
}

/** Unlocks `{ locked, place }` read from stdin with the api's secrets module and SECRETS_KEY, printing the value. */
const unlockScript = `
import { Secrets, SecretsKey } from '/app/dist/secrets/secrets.js';
let input = '';
for await (const chunk of process.stdin) input += chunk;
const { locked, place } = JSON.parse(input);
const secrets = new Secrets({ current: new SecretsKey(process.env.SECRETS_KEY), previous: [] });
const value = secrets.unlock(locked, place);
process.stdout.write(typeof value === 'string' ? value : 'unreadable');
`;

/** A PDF uploaded after the switch gets Auto-tag's renamed PDF tag and a thumbnail. */
async function newPdfIsTaggedWithThumbnail(cookie: string): Promise<void> {
  let id = '';
  await step(
    'the Owner uploads a new PDF',
    async () => {
      const uploaded = await uploadFile(cookie, 'gas-bill.pdf', invoicePdf());
      expectEqual(uploaded.status, 201, 'POST /api/v1/documents status');
      id = uploaded.document.id;
    },
    0,
  );
  await step(
    'the new PDF gets the tag Scans from Auto-tag and a thumbnail',
    async () => {
      const answer = await get(`/api/v1/documents/${id}`, cookie);
      const { tags, thumbnailUrl } = JSON.parse(answer.body) as {
        tags: { name: string }[];
        thumbnailUrl: string | null;
      };
      expectEqual(
        { tags: tags.map(({ name }) => name), thumbnail: thumbnailUrl !== null },
        { tags: ['Scans'], thumbnail: true },
        'the new PDF',
      );
      if (thumbnailUrl !== null) {
        expectEqual((await get(thumbnailUrl, cookie)).status, 200, 'GET its thumbnail status');
      }
    },
    120,
  );
}

/**
 * No saved text and no thumbnail of a version from before the switch was made again: each keeps the same
 * saved-at time, and each thumbnail file the same write time and bytes.
 */
async function nothingRemade(install: Install, kept: Kept): Promise<void> {
  await step(
    'no file text or thumbnail was made again: same saved-at times, same thumbnail files and bytes',
    () => {
      const before = (lines: string[], versions: Set<string>) =>
        lines.filter((line) => versions.has(line.split(' ')[0] ?? ''));
      const versions = new Set(
        [...kept.texts, ...kept.thumbnails].map((line) => line.split(' ')[0] ?? ''),
      );
      expectEqual(
        {
          texts: before(savedTexts(install), versions),
          thumbnails: before(thumbnails(install), versions),
        },
        { texts: kept.texts, thumbnails: kept.thumbnails },
        'saved texts and thumbnails of the versions from before',
      );
    },
    0,
  );
}

// What `pnpm upgrade-check` (scripts/upgrade-check.ts) puts into the earlier release's install, using only calls
// every release it may start from has: the Owner by `paperstack setup`, then plain api calls on the web port, no
// browser. A Member and a Viewer join with invite links; a private folder only the Member is named on; a
// document limited to the Member; a small text PDF with three versions (the first restored), a PNG and the OCR
// receipt; a tag and one value of each field type; a documents:read access token and a second one revoked;
// Auto-tag (built from the earlier release, scripts/upgrade-check-stack.ts) on, its PDF tag renamed, keeping a
// record of each file it tags; OCR on, reading the receipt; AI on with an address and an API key saved (a plugin
// secret), never called. The audit log records all of it. The fill answers the snapshot it must show
// (scripts/upgrade-check-snapshot.ts) and what the checks after the switch need (scripts/upgrade-check-after.ts).
import { randomBytes } from 'node:crypto';
import {
  receiptPicture,
  solidPng,
  textPdf,
  twoPagePdf,
  untidyPdf,
} from '@paperstack/config/test-files';

import { makeToken } from './smoke-access-tokens.ts';
import { isFoundByText } from './smoke-file-texts.ts';
import {
  expectEqual,
  get,
  joinedTeammate,
  patch,
  post,
  put,
  remove,
  sha256,
  signIn,
  step,
  uploadFile,
} from './smoke-http.ts';
import { addVersion } from './smoke-versions.ts';
import {
  type DocumentSeen,
  type PluginSeen,
  type Snapshot,
  auditOf,
  autoTagRecords,
  installIsSettled,
} from './upgrade-check-snapshot.ts';
import type { Install } from './upgrade-check-stack.ts';

/** Someone in the install, by name, email and password. */
export interface Person {
  name: string;
  email: string;
  password: string;
}

/** The Owner `paperstack setup` makes, of the organization `organization`. */
export const owner = {
  organization: 'Upgrade Check',
  name: 'Uma Okafor',
  email: 'uma@upgrade-check.example',
  password: 'copper kites cross 6 slow rivers',
};

/** The Member and the Viewer, who join with the Owner's invite links. */
export const member: Person = {
  name: 'Mo Mensah',
  email: 'mo@upgrade-check.example',
  password: 'seven lanterns guard the old mill',
};
export const viewer: Person = {
  name: 'Vi Varga',
  email: 'vi@upgrade-check.example',
  password: 'quiet herons count 4 grey stones',
};

/** The Auto-tag settings saved: its PDF tag renamed. */
const autoTagSettings = { pdfTag: 'Scans' };
/** The AI settings saved besides its API key: an address it is never sent to, and no suggesting on its own. */
const aiSettings = {
  provider: 'other',
  address: 'http://ai.upgrade-check.invalid/v1',
  model: 'llama3.2',
  autoSuggest: false,
};

/** What the fill made that the checks after the switch use. */
export interface Filled {
  /** The snapshot the install must show, before the switch and after it. */
  expected: Snapshot;
  /** When the fill's last audit entry happened: the snapshot's audit log ends there. */
  auditUntil: string;
  organizationId: string;
  /** The PDF with three versions, the PNG in the private folder, the document limited to the Member, the receipt. */
  documents: { bill: string; photo: string; lease: string; receipt: string };
  /** The documents:read token kept, and the one revoked. */
  tokens: { kept: string; revoked: string };
  /** The AI API key saved, fresh each run so nothing could hold it before. */
  apiKey: string;
}

/** `paperstack setup` in `install` makes the Owner, who signs in; answers the session cookie. */
export async function setUpOwner(install: Install): Promise<string> {
  await step(
    'docker compose exec api paperstack setup --password-stdin makes the Owner',
    () => {
      install.inApi(
        [
          ...['paperstack', 'setup', '--organization', owner.organization, '--name', owner.name],
          ...['--email', owner.email, '--password-stdin'],
        ],
        `${owner.password}\n`,
      );
    },
    0,
  );
  return signIn(owner.email, owner.password);
}

/** A fresh sign-in of the Owner, after the switch. */
export const signInAgain = () => signIn(owner.email, owner.password);

/** The id in a 201 answer's JSON body. */
function madeId({ status, body }: { status: number; body: string }, what: string): string {
  expectEqual(status, 201, `${what} status (${body})`);
  return (JSON.parse(body) as { id: string }).id;
}

/** POSTs `body` to `path` as `cookie`, which makes something; answers its id. */
const made = async (path: string, body: unknown, cookie: string) =>
  madeId(await post(path, body, cookie), `POST ${path}`);

/** Fails unless `answer` has status `status`. */
const answered = (answer: { status: number; body: string }, status: number, what: string) => {
  expectEqual(answer.status, status, `${what} status (${answer.body})`);
};

/** Uploads `bytes` as `name` into `folderId` (the top when left out) as `cookie`; answers the document. */
async function uploaded(cookie: string, name: string, bytes: Buffer, folderId?: string) {
  const sent = await uploadFile(cookie, name, bytes, folderId);
  expectEqual(sent.status, 201, `upload of ${name} status`);
  return sent.document;
}

/** The id of whoever `cookie` signs in, and of their organization. */
async function me(cookie: string): Promise<{ id: string; organizationId: string }> {
  const answer = await get('/api/v1/me', cookie);
  answered(answer, 200, 'GET /api/v1/me');
  const { user, membership } = JSON.parse(answer.body) as {
    user: { id: string };
    membership: { organizationId: string };
  };
  return { id: user.id, organizationId: membership.organizationId };
}

/** Installs plugin `name` and turns it on as `cookie`, approving `scopes`, then saves `settings`. */
async function turnOn(
  cookie: string,
  name: string,
  scopes: string[],
  settings: Record<string, unknown> = {},
): Promise<void> {
  // Sent once: trying again would be refused as done already.
  await step(
    `the Owner installs ${name} and turns it on${Object.keys(settings).length > 0 ? ', saving its settings' : ''}`,
    async () => {
      answered(await post(`/api/v1/plugins/${name}/install`, {}, cookie), 200, 'install');
      const enabled = await post(
        `/api/v1/plugins/${name}/enable`,
        { approvedScopes: scopes },
        cookie,
      );
      answered(enabled, 200, 'enable');
      if (Object.keys(settings).length === 0) return;
      const saved = await patch(`/api/v1/plugins/${name}/settings`, { settings }, cookie);
      answered(saved, 200, `PATCH /api/v1/plugins/${name}/settings`);
    },
    0,
  );
}

/** A plain field made, the value sent to the PDF, and the value the api answers for it. */
interface PlainFieldFill {
  name: string;
  type: string;
  sent: string | boolean;
  saved: string | boolean;
}

/** The fields of one value each, of every type but the user and option ones. */
const plainFields: PlainFieldFill[] = [
  { name: 'Supplier', type: 'text', sent: 'Harbour Water Co', saved: 'Harbour Water Co' },
  { name: 'Amount', type: 'number', sent: '42.50', saved: '42.50' },
  { name: 'Due date', type: 'date', sent: '2026-03-12', saved: '2026-03-12' },
  {
    name: 'Paid at',
    type: 'date_time',
    sent: '2026-03-12T10:30+01:00',
    saved: '2026-03-12T09:30:00.000Z',
  },
  {
    name: 'Portal',
    type: 'link',
    sent: 'harbour-water.example',
    saved: 'https://harbour-water.example',
  },
  { name: 'Paid', type: 'yes_no', sent: false, saved: false },
];

/** The option fields: their options, and those chosen on the PDF. */
const optionFields = [
  { name: 'Kind', type: 'select', options: ['Utility', 'Rent'], chosen: ['Utility'] },
  {
    name: 'Rooms',
    type: 'multi_select',
    options: ['Kitchen', 'Bath'],
    chosen: ['Kitchen', 'Bath'],
  },
];

/**
 * Makes one field of each type as `cookie` and sets its value on `documentId` (the Member `memberId` in the user
 * field); answers each value as the document must show it, by field name.
 */
async function fillFields(
  cookie: string,
  documentId: string,
  memberId: string,
): Promise<Record<string, unknown>> {
  const valueAt = (fieldId: string) => `/api/v1/documents/${documentId}/fields/${fieldId}`;
  const set = async (fieldId: string, value: unknown, name: string) => {
    answered(await put(valueAt(fieldId), cookie, { value }), 200, `setting ${name}`);
  };
  const values: Record<string, unknown> = {};
  for (const { name, type, sent, saved } of plainFields) {
    await set(await made('/api/v1/fields', { name, type }, cookie), sent, name);
    values[name] = saved;
  }
  const reviewer = await made('/api/v1/fields', { name: 'Reviewer', type: 'user' }, cookie);
  await set(reviewer, [memberId], 'Reviewer');
  values['Reviewer'] = [{ id: memberId, name: member.name, deactivated: false }];
  for (const { name, type, options, chosen } of optionFields) {
    const fieldId = await made('/api/v1/fields', { name, type }, cookie);
    const optionIds: string[] = [];
    for (const option of options) {
      const optionId = await made(`/api/v1/fields/${fieldId}/options`, { name: option }, cookie);
      if (chosen.includes(option)) optionIds.push(optionId);
    }
    // A select field takes its one option's id; a multi-select is ticked option by option.
    if (type === 'select') await set(fieldId, optionIds[0], name);
    for (const optionId of type === 'select' ? [] : optionIds) {
      answered(
        await put(`${valueAt(fieldId)}/options/${optionId}`, cookie),
        200,
        `ticking ${name}`,
      );
    }
    values[name] = type === 'select' ? optionIds[0] : optionIds;
  }
  return values;
}

/** Fills the install as `cookie` (the Owner); answers what it made and the snapshot it must show. */
export async function fill(install: Install, cookie: string): Promise<Filled> {
  const files = {
    bill: textPdf(),
    billCorrected: untidyPdf(),
    photo: await solidPng(64, 48, '#3366cc'),
    lease: twoPagePdf(),
    receipt: await receiptPicture('jpg'),
  };
  const apiKey = `upgrade-check-${randomBytes(16).toString('hex')}`;
  const ids = { memberId: '', viewerId: '', organizationId: '', household: '', private: '' };
  // Each sent once: trying again would be refused (taken names, people already there) or make a second one.
  await step(
    'a Member and a Viewer join with the Owner’s invite links',
    async () => {
      ids.memberId = (await me(await joinedTeammate(cookie, { ...member, role: 'member' }))).id;
      ids.viewerId = (await me(await joinedTeammate(cookie, { ...viewer, role: 'viewer' }))).id;
      ids.organizationId = (await me(cookie)).organizationId;
    },
    0,
  );
  await step(
    'the Owner makes the folder Household and the folder Private, limited and naming only the Member',
    async () => {
      ids.household = await made('/api/v1/folders', { name: 'Household', parentId: null }, cookie);
      ids.private = await made('/api/v1/folders', { name: 'Private', parentId: null }, cookie);
      answered(
        await put(`/api/v1/folders/${ids.private}/access/limited`, cookie, { limited: true }),
        200,
        'limiting Private',
      );
      const named = await put(
        `/api/v1/folders/${ids.private}/access/people/${ids.memberId}`,
        cookie,
        { level: 'edit' },
      );
      answered(named, 200, 'naming the Member on Private');
    },
    0,
  );
  await turnOn(cookie, 'auto-tag', ['documents:write', 'tags:write'], autoTagSettings);
  const documents = { bill: '', photo: '', lease: '', receipt: '' };
  const seen: DocumentSeen[] = [];
  await step(
    'the Owner uploads a text PDF into Household with a tag, one value of each field type and 3 versions (the first restored), a PNG into Private and a document limited to the Member',
    async () => {
      const tagId = await made('/api/v1/tags', { name: 'Bills', color: 'amber' }, cookie);
      const bill = await uploaded(cookie, 'water-bill.pdf', files.bill, ids.household);
      documents.bill = bill.id;
      answered(
        await put(`/api/v1/documents/${bill.id}/tags/${tagId}`, cookie),
        200,
        'tagging Bills',
      );
      const values = await fillFields(cookie, bill.id, ids.memberId);
      const second = { name: 'water-bill-corrected.pdf', bytes: files.billCorrected };
      expectEqual(
        await addVersion(cookie, bill.id, second, 'Corrected total'),
        201,
        'version 2 status',
      );
      answered(
        await post(`/api/v1/documents/${bill.id}/versions/1/restore`, {}, cookie),
        201,
        'restoring version 1',
      );
      const photo = await uploaded(cookie, 'family-photo.png', files.photo, ids.private);
      const lease = await uploaded(cookie, 'lease.pdf', files.lease);
      const limited = await put(`/api/v1/documents/${lease.id}/access/limited`, cookie, {
        limited: true,
        people: [{ userId: ids.memberId, level: 'view' }],
      });
      answered(limited, 200, 'limiting the lease to the Member');
      Object.assign(documents, { photo: photo.id, lease: lease.id });
      seen.push(
        {
          id: bill.id,
          title: bill.title,
          tags: ['Bills', autoTagSettings.pdfTag],
          folder: 'Household',
          values,
          access: { limited: false, people: [] },
          versions: [
            {
              number: 1,
              fileName: 'water-bill.pdf',
              restoredFrom: null,
              sha256: sha256(files.bill),
            },
            {
              number: 2,
              fileName: second.name,
              restoredFrom: null,
              sha256: sha256(files.billCorrected),
            },
            { number: 3, fileName: 'water-bill.pdf', restoredFrom: 1, sha256: sha256(files.bill) },
          ],
        },
        // Plugins never see a limited document, nor one in a limited folder: Auto-tag tags neither.
        lone(photo, 'family-photo.png', [], 'Private', sha256(files.photo)),
        {
          ...lone(lease, 'lease.pdf', [], null, sha256(files.lease)),
          access: { limited: true, people: [{ name: member.name, level: 'view' }] },
        },
      );
    },
    0,
  );
  await turnOn(cookie, 'ocr', ['documents:write']);
  await step(
    'the Owner uploads the receipt, which OCR reads',
    async () => {
      const receipt = await uploaded(cookie, 'receipt.jpg', files.receipt);
      documents.receipt = receipt.id;
      seen.push(lone(receipt, 'receipt.jpg', ['Image'], null, sha256(files.receipt)));
    },
    0,
  );
  await isFoundByText(cookie, documents.receipt, 'Starbucks', 'the receipt', 180);
  await isFoundByText(cookie, documents.bill, 'harbourmaster', 'the text PDF', 120);
  const tokens = await madeTokens(cookie);
  await turnOn(cookie, 'ai', ['documents:write', 'tags:write'], { ...aiSettings, apiKey });
  await installIsSettled(cookie);
  const audit = await auditOf(cookie);
  const expected: Snapshot = {
    documents: seen.sort((a, b) => a.id.localeCompare(b.id)),
    folders: [
      { name: 'Household', parent: null, limited: false, people: [] },
      {
        name: 'Private',
        parent: null,
        limited: true,
        people: [{ name: member.name, level: 'edit' }],
      },
    ],
    audit: { count: audit.count, lastId: audit.lastId },
    plugins: expectedPlugins(),
    autoTagRecords: autoTagRecords(install),
  };
  expectEqual(expected.autoTagRecords > 0, true, 'Auto-tag kept records of the files it tagged');
  return {
    expected,
    auditUntil: audit.until,
    organizationId: ids.organizationId,
    documents,
    tokens,
    apiKey,
  };
}

/** A document of one uploaded version, as the snapshot keeps it. */
function lone(
  document: { id: string; title: string },
  fileName: string,
  tags: string[],
  folder: string | null,
  bytesSha256: string,
): DocumentSeen {
  return {
    id: document.id,
    title: document.title,
    tags,
    folder,
    values: {},
    access: { limited: false, people: [] },
    versions: [{ number: 1, fileName, restoredFrom: null, sha256: bytesSha256 }],
  };
}

/** The plugins the fill turned on, as the snapshot keeps them. */
const expectedPlugins = (): PluginSeen[] => [
  { name: 'ai', state: 'enabled', settings: aiSettings, secretsSet: ['apiKey'] },
  { name: 'auto-tag', state: 'enabled', settings: autoTagSettings, secretsSet: [] },
  { name: 'ocr', state: 'enabled', settings: {}, secretsSet: [] },
];

/** The Owner (`cookie`) makes two documents:read tokens and revokes the second; answers both tokens. */
async function madeTokens(cookie: string): Promise<Filled['tokens']> {
  const scopes = ['documents:read'];
  const kept = await makeToken(owner, cookie, { name: 'Upgrade check backup', scopes });
  const revoked = await makeToken(owner, cookie, { name: 'Upgrade check old script', scopes });
  await step(
    'DELETE /api/v1/access-tokens/{id} revokes the second token',
    async () => {
      answered(await remove(`/api/v1/access-tokens/${revoked.id}`, cookie), 204, 'revoking');
    },
    0,
  );
  return { kept: kept.token, revoked: revoked.token };
}

import type { DefaultLevel, FolderLevel } from '../database/schema/index.js';
import { pluginStages } from './stage-plugin-fills.js';
import type { StartingPoint } from './starting-points.js';

// What each starting point's fill made (ADR 0132), written as the public api shows it today: the
// record the upgrade walk's "everything survives" check compares with. Each stage lists only what
// its own fill added or changed; a stage's check covers every stage up to it.

/** A person a fill made, with the password it hashed. */
export interface Person {
  name: string;
  email: string;
  password: string;
  role: 'owner' | 'admin' | 'member' | 'viewer';
  deactivated: boolean;
}

/** One version of a document, by its number's place in the list (the first is version 1). */
interface Version {
  /** Its file's SHA-256, as downloaded. */
  sha256: string;
  /** Its file name, when it differs from the document's. */
  fileName?: string;
  changeNote?: string;
  /** The version it was restored from. */
  restoredFrom?: number;
  /** Its thumbnail's SHA-256 as served, when the worker made one before the upgrade. */
  thumbnailSha256?: string;
}

/**
 * A person's level on a document or folder, when it isn't what their role and the organization's
 * default level give (see {@link levelByRole}); `null` when they can't see it at all.
 */
export type Levels = Partial<Record<string, FolderLevel | null>>;

/** A document a fill made, with its versions oldest first. */
export interface Document {
  title: string;
  fileName: string;
  description: string;
  mimeType: string;
  /** The name of who added it. */
  createdBy: string;
  /** The name of its folder, or null at the top. */
  folder: string | null;
  tags: string[];
  /** Its field values by field name: user values as names, select options as option names. */
  values: Record<string, unknown>;
  versions: Version[];
  /** The people a limited document names, by name, at their saved level; left out when not limited. */
  limitedTo?: Record<string, FolderLevel>;
  levels?: Levels;
}

/** A folder a fill made. */
interface Folder {
  name: string;
  parent: string | null;
  limited?: boolean;
  /** The people it names, by name, at their saved level. */
  people?: Record<string, FolderLevel>;
  levels?: Levels;
}

/** An audit entry as the audit log lists it, its doer and token by name. */
export interface AuditSeen {
  activity: string;
  doer: string;
  subject: { kind: string; name: string };
  details: Record<string, unknown>;
  /** The activity of the entry that caused it. */
  causedBy?: string;
  /** The name of the access token it was done with. */
  accessToken?: string;
  /** The plugin that did it, by its fixed name (`doer` is then its display name). */
  doerPlugin?: string;
}

/** An access token a fill made, with the token it hashed. */
interface Token {
  /** The name of whose it is. */
  holder: string;
  name: string;
  token: string;
  scopes: string[];
  /** Revoked (or expired): refused, and gone from the lists once ended for 30 days. */
  ended: boolean;
}

/** What one stage's fill made or changed. */
export interface Stage {
  /** The organization as it stands after the fill; its logo by the stored file's SHA-256. */
  organization?: { name: string; slug: string; logoSha256: string | null };
  /** What everyone gets where nothing names them, as it stands after the fill. */
  defaultLevel?: DefaultLevel;
  people?: Person[];
  documents?: Document[];
  /** Titles of documents in the trash longer than it keeps them: deleted for good at start. */
  goneForGood?: string[];
  folders?: Folder[];
  tags?: { name: string; color: string }[];
  fields?: { name: string; type: string; options?: string[] }[];
  /** The current version's file text of documents, by title; any other is not read yet. */
  texts?: Record<string, { state: 'read' | 'failed'; text: string }>;
  /** Searches and the titles they find, as the Owner unless `as` names someone. */
  searches?: { q: string; as?: string; finds: string[] }[];
  /** The audit log's entries, oldest first. */
  audit?: AuditSeen[];
  tokens?: Token[];
}

const ann = 'Ann Lee';
const al = 'Al Ortiz';
const mo = 'Mo Diaz';
const vi = 'Vi Park';

/** What a text file's document shows: at the top, no tags or values, one version. */
const textFile = (
  title: string,
  fileName: string,
  createdBy: string,
  sha256: string,
  folder: string | null = null,
): Document => ({
  title,
  fileName,
  description: '',
  mimeType: 'text/plain',
  createdBy,
  folder,
  tags: [],
  values: {},
  versions: [{ sha256 }],
});

/**
 * What each starting point's fill made, by the line's name; from v0.9 on in
 * `stage-plugin-fills.ts`. Frozen with its fill.
 */
const stages: Record<string, Stage> = {
  'v0.1': {
    // The slug is filled in from the name at the first start that knows slugs.
    organization: { name: 'Walk & Co', slug: 'walk-co', logoSha256: null },
    people: [
      {
        name: ann,
        email: 'Ann@Example.com',
        password: 'ann walks the stages',
        role: 'owner',
        deactivated: false,
      },
    ],
    documents: [
      textFile(
        'Welcome letter',
        'Welcome letter.txt',
        ann,
        '191daa7336b252839ac7208974f731e2696762906a4ae7a02064272ed529324d',
      ),
      {
        ...textFile(
          'Receipt',
          'Receipt.pdf',
          ann,
          'f05224de3598516bf317d4c0755bc9ea91d500c914f7fe4d3bb55ee1f232baee',
        ),
        mimeType: 'application/pdf',
      },
    ],
  },
  'v0.2': {
    organization: {
      name: 'Walk & Co',
      slug: 'walk-and-co',
      logoSha256: '6e395e931b1e827f0baa32f3c0b23a8176b1f1c3e960c6720aa408c2f40925a5',
    },
    people: [
      {
        name: al,
        email: 'al@example.com',
        password: 'al walks the stages',
        role: 'admin',
        deactivated: false,
      },
      {
        name: mo,
        email: 'mo@example.com',
        password: 'mo walks the stages',
        role: 'member',
        deactivated: false,
      },
      {
        name: vi,
        email: 'vi@example.com',
        password: 'vi walks the stages',
        role: 'viewer',
        deactivated: false,
      },
      {
        name: 'Di Brook',
        email: 'di@example.com',
        password: 'di walks the stages',
        role: 'member',
        deactivated: true,
      },
    ],
    documents: [
      textFile(
        'Meeting notes',
        'Meeting notes.txt',
        mo,
        'fb75131d5ebd1f6dcf38a0f03410f8a81e433d5a4d7949b4f62023e0bb3edfa2',
      ),
    ],
  },
  'v0.3': {
    folders: [
      { name: 'Finance', parent: null },
      { name: '2026', parent: 'Finance' },
    ],
    tags: [
      { name: 'Urgent', color: 'red' },
      { name: 'Paid', color: 'green' },
    ],
    documents: [
      {
        title: 'Chair photo',
        fileName: 'IMG_0042.png',
        description: 'The chairs we bought for the office.',
        mimeType: 'image/png',
        createdBy: al,
        folder: '2026',
        tags: ['Paid', 'Urgent'],
        values: {},
        versions: [{ sha256: 'dd915b90373761e223a1c7dc5b1c2903e06c5012f1dc67abaf2d35f879d9a379' }],
      },
    ],
    goneForGood: ['Old draft'],
  },
  'v0.4': {
    fields: [
      { name: 'Invoice number', type: 'text' },
      { name: 'Amount', type: 'number' },
      { name: 'Approvers', type: 'user' },
      { name: 'Status', type: 'select', options: ['Open', 'Done'] },
      { name: 'Labels', type: 'multi_select', options: ['Office', 'Furniture', 'Travel'] },
      { name: 'Due', type: 'date' },
      { name: 'Sent at', type: 'date_time' },
      { name: 'Portal', type: 'link' },
      { name: 'Settled', type: 'yes_no' },
    ],
    documents: [
      {
        ...textFile(
          'Invoice 0043',
          'invoice-0043.txt',
          al,
          '76fadb61ee4c1be4e96e150e33e90654dbefbde3472cc40f677ec0ec86d9e738',
          'Finance',
        ),
        values: {
          'Invoice number': 'INV-0043',
          Amount: '1250.50',
          Approvers: [mo, ann],
          Status: 'Done',
          Labels: ['Office', 'Furniture'],
          Due: '2025-10-01',
          'Sent at': '2025-09-02T14:30:00.000Z',
          Portal: 'https://portal.example.com/invoices/0043',
          Settled: true,
        },
      },
    ],
  },
  'v0.5': {
    documents: [
      {
        title: 'Floor plan',
        fileName: 'floor-plan.png',
        description: '',
        mimeType: 'image/png',
        createdBy: mo,
        folder: null,
        tags: [],
        values: {},
        versions: [
          {
            sha256: '9a502895f071271b4975b4a75eabc5ccc609ec65789c81235e273590407f214d',
            thumbnailSha256: 'aab806646321b362c58adc7d3591d021ce91fb1db2023f3c86dbacfa90bf0ae7',
          },
          // Making its thumbnail failed: none is served, and none is remade.
          {
            sha256: 'fd692534240c7928dcddca32abeabfa330015acf536e97a38f739d9d89266317',
            fileName: 'floor-plan-v2.png',
            changeNote: 'Moved the desks',
          },
          {
            sha256: '9a502895f071271b4975b4a75eabc5ccc609ec65789c81235e273590407f214d',
            restoredFrom: 1,
            thumbnailSha256: 'aab806646321b362c58adc7d3591d021ce91fb1db2023f3c86dbacfa90bf0ae7',
          },
        ],
      },
    ],
  },
  'v0.6': {
    documents: [
      textFile(
        'Budget plan',
        'budget-2026.txt',
        al,
        'a4ba7baca4c20a29049a704bf0ee67e8a1bff7609294f9d29aa7891f6c85f751',
        'Finance',
      ),
    ],
    texts: {
      'Budget plan': {
        state: 'read',
        text: 'Budget plan for 2026\n\nNew desks: 4,000\nCoffee machine for the café: 650',
      },
      Receipt: {
        state: 'read',
        text: 'Quarterly report for the year 2026\n\nSigned by the harbourmaster',
      },
      'Chair photo': { state: 'failed', text: '' },
    },
    // Words only inside the file text, found with no worker running; "cafe" without its accent.
    searches: [
      { q: 'harbourmaster', finds: ['Receipt'] },
      { q: 'desks cafe', finds: ['Budget plan'] },
      { q: 'harbourmaster', as: vi, finds: ['Receipt'] },
    ],
  },
  'v0.7': {
    defaultLevel: 'edit',
    folders: [
      {
        name: 'HR',
        parent: null,
        limited: true,
        people: { [mo]: 'upload' },
        levels: { [mo]: 'upload', [vi]: null },
      },
      {
        name: 'Archive',
        parent: null,
        people: { [mo]: 'view', [vi]: 'view' },
        levels: { [mo]: 'view', [vi]: 'view' },
      },
    ],
    documents: [
      {
        ...textFile(
          'Payroll',
          'payroll-march.txt',
          al,
          '34474e5717af926daf0c5b7268a15cf437c9dea3acd21a571e0768ee1da4bcec',
          'HR',
        ),
        levels: { [mo]: 'upload', [vi]: null },
      },
      {
        ...textFile(
          'Contract',
          'contract.txt',
          al,
          'b9da96d778c95bf51b0e9b41d54b4836297eb34d21de2b46e719135e8de78bbf',
        ),
        limitedTo: { [vi]: 'view' },
        levels: { [mo]: null, [vi]: 'view' },
      },
      {
        ...textFile(
          'Old plan',
          'old-plan.txt',
          al,
          'e0e884efb18a050255ae81b614fefaf39e78686b7ae859682d0f3e5d3db47bf9',
          'Archive',
        ),
        levels: { [mo]: 'view', [vi]: 'view' },
      },
    ],
    // The limited document's words stay hidden from those it doesn't name.
    searches: [
      { q: 'payroll', as: vi, finds: [] },
      { q: 'contract', as: mo, finds: [] },
      { q: 'contract', as: vi, finds: ['Contract'] },
    ],
    audit: [
      {
        activity: 'user.signed_in',
        doer: ann,
        subject: { kind: 'person', name: ann },
        details: {},
      },
      {
        activity: 'organization.default_level_changed',
        doer: ann,
        subject: { kind: 'organization', name: 'Walk & Co' },
        details: { level: { from: 'delete', to: 'edit' } },
      },
      {
        activity: 'folder.created',
        doer: al,
        subject: { kind: 'folder', name: 'HR' },
        details: { folder: null },
      },
      {
        activity: 'folder.limited',
        doer: al,
        subject: { kind: 'folder', name: 'HR' },
        details: {},
      },
      {
        activity: 'folder.person_added',
        doer: al,
        subject: { kind: 'folder', name: 'HR' },
        details: { person: mo, level: 'upload' },
      },
      {
        activity: 'document.uploaded',
        doer: al,
        subject: { kind: 'document', name: 'Payroll' },
        details: { folder: 'HR' },
      },
      {
        activity: 'document.access_limited',
        doer: al,
        subject: { kind: 'document', name: 'Contract' },
        details: { people: [] },
      },
      {
        activity: 'document.person_added',
        doer: al,
        subject: { kind: 'document', name: 'Contract' },
        details: { person: vi, level: 'view' },
        causedBy: 'document.access_limited',
      },
    ],
  },
  'v0.8': {
    tokens: [
      {
        holder: mo,
        name: 'Backup script',
        token: 'pst_MoKeepsThisTokenAcrossEveryStageOfTheWalk010pRXCO',
        scopes: ['documents:read'],
        ended: false,
      },
      {
        holder: mo,
        name: 'Old script',
        token: 'pst_MoRevokedThisTokenLongBeforeTheUpgrade0000215HYda',
        scopes: ['documents:read', 'documents:write'],
        ended: true,
      },
    ],
    audit: [
      {
        activity: 'access_token.created',
        doer: mo,
        subject: { kind: 'access_token', name: 'Backup script' },
        details: {
          person: mo,
          userId: 'a1000000-0000-7000-8000-000000000002',
          hint: 'RXCO',
          scopes: ['documents:read'],
          expiresAt: '2030-01-05T09:00:00.000Z',
        },
      },
      {
        activity: 'document.downloaded',
        doer: mo,
        subject: { kind: 'document', name: 'Welcome letter' },
        details: { version: 1 },
        accessToken: 'Backup script',
      },
      ...(['access_token.created', 'access_token.revoked'] as const).map((activity) => ({
        activity,
        doer: activity === 'access_token.created' ? mo : ann,
        subject: { kind: 'access_token', name: 'Old script' },
        details: {
          person: mo,
          userId: 'a1000000-0000-7000-8000-000000000002',
          hint: 'HYda',
          scopes: ['documents:read', 'documents:write'],
          expiresAt: '2027-01-06T09:00:00.000Z',
        },
      })),
    ],
  },
  ...pluginStages,
};

/** Everything the fills of `points` made, the later stages' organization replacing earlier ones. */
export function stagesUpTo(points: readonly StartingPoint[]): Required<Stage> {
  const all: Required<Stage> = {
    organization: { name: '', slug: '', logoSha256: null },
    defaultLevel: 'delete',
    people: [],
    documents: [],
    goneForGood: [],
    folders: [],
    tags: [],
    fields: [],
    texts: {},
    searches: [],
    audit: [],
    tokens: [],
  };
  for (const point of points) {
    const stage = stages[point.name];
    if (!stage) throw new Error(`No "everything survives" check is written for ${point.name}`);
    all.organization = stage.organization ?? all.organization;
    all.defaultLevel = stage.defaultLevel ?? all.defaultLevel;
    all.people.push(...(stage.people ?? []));
    all.documents.push(...(stage.documents ?? []));
    all.goneForGood.push(...(stage.goneForGood ?? []));
    all.folders.push(...(stage.folders ?? []));
    all.tags.push(...(stage.tags ?? []));
    all.fields.push(...(stage.fields ?? []));
    Object.assign(all.texts, stage.texts);
    all.searches.push(...(stage.searches ?? []));
    all.audit.push(...(stage.audit ?? []));
    all.tokens.push(...(stage.tokens ?? []));
  }
  return all;
}

const levelOrder: readonly FolderLevel[] = [
  'view',
  'download',
  'upload',
  'edit',
  'delete',
  'manage',
];

/**
 * A person's level where nothing names them: the Owner and Admins always Manage, a Member gets the
 * organization's default level, a Viewer the same but never past Download.
 */
export function levelByRole(role: Person['role'], defaultLevel: DefaultLevel): FolderLevel {
  if (role === 'owner' || role === 'admin') return 'manage';
  if (role === 'viewer' && levelOrder.indexOf(defaultLevel) > levelOrder.indexOf('download'))
    return 'download';
  return defaultLevel;
}

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { emptyAuditLog } from '../testing/audit.js';
import { addDocuments } from '../testing/documents.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson } from '../testing/users.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** A call that changes nothing: its method, path and JSON body, if any. */
type NoChange = [method: string, path: string, body?: object];

/** Puts a row into `table` with `columns` and answers its id. */
async function add(harness: Harness, table: string, columns: Record<string, unknown>) {
  const names = Object.keys(columns);
  const [row] = await harness.sql(
    `insert into ${table} (${names.join(', ')})
     values (${names.map((_, index) => `$${String(index + 1)}`).join(', ')}) returning id::text`,
    Object.values(columns),
  );
  return String(row?.id);
}

/** What the owner's rows carry: the organization and who made them. */
const ownedBy = (harness: Harness) => ({
  organization_id: harness.owner.organizationId,
  created_by: harness.owner.userId,
});

/** A Member named on folder HR (limited) at Can delete, and on document Salary (limited) at Can view. */
async function namedOnLimited(harness: Harness) {
  const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
    email: 'sara@example.com',
  });
  const folder = await add(harness, 'folders', { ...ownedBy(harness), name: 'HR', limited: true });
  await harness.sql(
    `insert into folder_people (folder_id, membership_id, level) values ($1, $2, 'delete')`,
    [folder, person.membershipId],
  );
  const [document = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
  await harness.sql('update documents set limited = true where id = $1', [document]);
  await harness.sql(
    `insert into document_people (document_id, membership_id, level) values ($1, $2, 'view')`,
    [document, person.membershipId],
  );
  return { person, folder, document };
}

/** Each area's calls that change nothing, as the owner makes them, from what `harness` holds. */
const noChanges: [string, (harness: Harness) => Promise<NoChange[]>][] = [
  [
    'folders',
    async (harness) => {
      const id = await add(harness, 'folders', { ...ownedBy(harness), name: 'Old' });
      return [
        ['PATCH', `/folders/${id}`, { name: 'Old' }],
        ['PATCH', `/folders/${id}`, { parentId: null }],
        ['PATCH', `/folders/${id}`, {}],
      ];
    },
  ],
  [
    'tags',
    async (harness) => {
      const columns = { ...ownedBy(harness), name: 'Invoice', color: 'blue' };
      const id = await add(harness, 'tags', columns);
      return [['PATCH', `/tags/${id}`, { name: 'Invoice', color: 'blue' }]];
    },
  ],
  [
    'fields and options',
    async (harness) => {
      const columns = { ...ownedBy(harness), name: 'Status', type: 'select', position: 1 };
      const field = await add(harness, 'fields', columns);
      const option = await add(harness, 'field_options', {
        field_id: field,
        name: 'Paid',
        color: 'green',
        position: 1,
      });
      return [
        ['PATCH', `/fields/${field}`, { name: 'Status' }],
        ['PATCH', `/fields/${field}/options/${option}`, { name: 'Paid', color: 'green' }],
      ];
    },
  ],
  [
    'access on folders and documents',
    async (harness) => {
      const { person, folder, document } = await namedOnLimited(harness);
      const open = await add(harness, 'folders', { ...ownedBy(harness), name: 'Board' });
      const [following = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
      const nobody = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
        email: 'omar@example.com',
      });
      return [
        ['PUT', `/folders/${folder}/access/limited`, { limited: true }],
        ['PUT', `/folders/${open}/access/limited`, { limited: false }],
        ['PUT', `/folders/${folder}/access/people/${person.userId}`, { level: 'delete' }],
        ['DELETE', `/folders/${folder}/access/people/${nobody.userId}`],
        ['PUT', `/documents/${document}/access/limited`, { limited: true }],
        ['PUT', `/documents/${following}/access/limited`, { limited: false }],
        ['PUT', `/documents/${document}/access/people/${person.userId}`, { level: 'view' }],
        ['DELETE', `/documents/${document}/access/people/${nobody.userId}`],
      ];
    },
  ],
  [
    'memberships',
    async (harness) => {
      const active = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
        email: 'bo@example.com',
      });
      const id = active.membershipId;
      return [
        ['PATCH', `/memberships/${id}`, { role: 'member' }],
        ['POST', `/memberships/${id}/reactivate`],
      ];
    },
  ],
  [
    'the organization',
    async (harness) => {
      const [organization] = await harness.sql(
        'select name, slug, default_level from organizations where id = $1',
        [harness.owner.organizationId],
      );
      return [
        ['PATCH', '/organization', { name: organization?.name, slug: organization?.slug }],
        ['PATCH', '/organization', { defaultLevel: organization?.default_level }],
        ['DELETE', '/organization/logo'],
      ];
    },
  ],
];

// Nothing changed, nothing sent: a call that changes nothing writes no audit entry, so sends no
// event either.
describe('a call that changes nothing', () => {
  let harness: Harness;

  beforeAll(async () => {
    harness = await startUploadHarness();
  });

  afterAll(async () => {
    await harness.stop();
  });

  it.each(noChanges)('on %s answers success, writes no entry and sends no event', async (_, of) => {
    await harness.reset();
    const calls = await of(harness);
    await emptyAuditLog(harness.databaseUrl);

    const statuses: number[] = [];
    for (const [method, path, body] of calls) {
      const response = await fetch(`${harness.url}/api/v1${path}`, {
        method,
        headers: { cookie: harness.cookie, 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
      });
      statuses.push(response.status);
    }

    expect(statuses.filter((status) => status >= 300)).toEqual([]);
    expect(await harness.sql('select activity from audit_entries')).toEqual([]);
    expect(await harness.sql('select name from events')).toEqual([]);
  });
});

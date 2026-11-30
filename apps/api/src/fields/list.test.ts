import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, addOtherOrganization, putInTrash } from '../testing/documents.js';
import { addFields } from '../testing/fields.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('GET /api/v1/fields', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  /** A Viewer of the same organization. */
  let viewerCookie: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer');
    viewerCookie = await signIn(harness.url, viewer);
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  async function list(cookie = harness.cookie) {
    const response = await fetch(`${harness.url}/api/v1/fields`, { headers: { cookie } });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  async function create(name: string, type: string) {
    const response = await fetch(`${harness.url}/api/v1/fields`, {
      method: 'POST',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name, type }),
    });
    return (await response.json()) as { id: string };
  }

  it('answers an empty list when the organization has no fields', async () => {
    expect(await list()).toEqual({ status: 200, body: { items: [], nextCursor: null } });
  });

  it('lists every field in creation order, a new one at the end, to every role', async () => {
    const amount = await create('Amount', 'number');
    const invoice = await create('Invoice Number', 'text');
    const vendor = await create('Vendor', 'text');

    const answer = await list(viewerCookie);

    expect(answer).toEqual({
      status: 200,
      body: {
        items: [
          { id: amount.id, name: 'Amount', type: 'number', documentCount: 0 },
          { id: invoice.id, name: 'Invoice Number', type: 'text', documentCount: 0 },
          { id: vendor.id, name: 'Vendor', type: 'text', documentCount: 0 },
        ],
        nextCursor: null,
      },
    });
  });

  it('lists all 100 fields at once', async () => {
    await addFields(harness.databaseUrl, harness.owner, 100);

    const answer = await list();

    expect(answer.body).toMatchObject({ nextCursor: null });
    expect(answer.body.items).toHaveLength(100);
  });

  it('counts the documents with a value for each field, leaving out the trash', async () => {
    const amount = await create('Amount', 'number');
    const invoice = await create('Invoice Number', 'text');
    const [first = '', second = '', trashed = ''] = await addDocuments(
      harness.databaseUrl,
      harness.owner,
      3,
    );
    await putInTrash(harness.databaseUrl, [trashed], harness.owner, '2026-03-01T10:00:00Z');
    await harness.sql(
      `insert into document_number_values (document_id, field_id, value)
       values ($1, $4, 12.5), ($2, $4, 3), ($3, $4, 7)`,
      [first, second, trashed, amount.id],
    );
    await harness.sql(
      `insert into document_text_values (document_id, field_id, value) values ($1, $2, 'INV-0042')`,
      [trashed, invoice.id],
    );

    const answer = await list();

    expect(answer.body.items).toEqual([
      expect.objectContaining({ name: 'Amount', documentCount: 2 }),
      expect.objectContaining({ name: 'Invoice Number', documentCount: 0 }),
    ]);
  });

  it("never lists another organization's fields", async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    await addFields(harness.databaseUrl, other, 3);
    await create('Amount', 'number');

    const answer = await list();

    expect(answer.body.items).toEqual([expect.objectContaining({ name: 'Amount' })]);
  });

  /** Adds an option to a field through the api. */
  async function addOption(fieldId: string, name: string, color: string) {
    const response = await fetch(`${harness.url}/api/v1/fields/${fieldId}/options`, {
      method: 'POST',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name, color }),
    });
    return (await response.json()) as { id: string };
  }

  it('gives select and multi-select fields their options in order, and text and number fields no options key', async () => {
    const invoice = await create('Invoice Number', 'text');
    const department = await create('Department', 'select');
    const regions = await create('Regions', 'multi_select');
    const amount = await create('Amount', 'number');
    const finance = await addOption(department.id, 'Finance', 'green');
    const legal = await addOption(department.id, 'Legal', 'blue');
    const eu = await addOption(regions.id, 'EU', 'indigo');

    const answer = await list(viewerCookie);

    expect(answer.body.items).toEqual([
      { id: invoice.id, name: 'Invoice Number', type: 'text', documentCount: 0 },
      {
        id: department.id,
        name: 'Department',
        type: 'select',
        documentCount: 0,
        options: [
          { id: finance.id, name: 'Finance', color: 'green', documentCount: 0 },
          { id: legal.id, name: 'Legal', color: 'blue', documentCount: 0 },
        ],
      },
      {
        id: regions.id,
        name: 'Regions',
        type: 'multi_select',
        documentCount: 0,
        options: [{ id: eu.id, name: 'EU', color: 'indigo', documentCount: 0 }],
      },
      { id: amount.id, name: 'Amount', type: 'number', documentCount: 0 },
    ]);
  });

  it("never shows another organization's options", async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    const [otherField] = await harness.sql(
      `insert into fields (organization_id, name, type, position, created_by)
       values ($1, 'Department', 'select', 1, $2) returning id::text`,
      [other.organizationId, other.userId],
    );
    await harness.sql(
      `insert into field_options (field_id, name, color, position) values ($1, 'Secret', 'red', 1)`,
      [otherField?.id],
    );
    const department = await create('Department', 'select');

    const answer = await list();

    expect(answer.body.items).toEqual([
      { id: department.id, name: 'Department', type: 'select', documentCount: 0, options: [] },
    ]);
  });
});

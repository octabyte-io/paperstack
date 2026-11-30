import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { filePart, multipart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signInAs } from '../testing/users.js';

describe('documents as a Member', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let cookie: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    const member = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');
    cookie = await signInAs(harness.url, member.email, member.password);
  });

  afterAll(async () => {
    await harness.stop();
  });

  it("uploads, lists and downloads the organization's documents", async () => {
    const lease = realPdf(100);
    const { body, contentType } = multipart([filePart('Lease.pdf', lease)]);
    const uploaded = await fetch(`${harness.url}/api/v1/documents`, {
      method: 'POST',
      headers: { cookie, 'content-type': contentType },
      body,
    });
    expect(uploaded.status).toBe(201);
    const { id } = (await uploaded.json()) as { id: string };

    const listed = await fetch(`${harness.url}/api/v1/documents`, { headers: { cookie } });
    expect(listed.status).toBe(200);
    expect(await listed.json()).toMatchObject({
      items: [{ id, title: 'Lease', fileName: 'Lease.pdf' }],
    });

    const downloaded = await fetch(`${harness.url}/api/v1/documents/${id}/download`, {
      headers: { cookie },
    });
    expect(downloaded.status).toBe(200);
    expect(Buffer.from(await downloaded.arrayBuffer()).equals(lease)).toBe(true);
  });
});

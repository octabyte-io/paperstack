import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addOtherOrganization, putInTrash } from '../testing/documents.js';
import { searchCalls } from '../testing/search.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('GET /api/v1/search: what a search finds in the file text', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof searchCalls>;

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = searchCalls(harness);
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** The ids found by `words`, in any order. */
  const found = async (words: string) => (await calls.find(words)).sort();

  it('finds a word only inside the file, needing every word somewhere in the name or the text', async () => {
    const contract = await calls.add({ title: 'Acme contract' });
    await calls.putText(contract, 'Either side may end it: see the termination clause on page 9.');
    const letter = await calls.add({ title: 'Letter' });
    await calls.putText(letter, 'A termination letter.');

    expect(await found('termination')).toEqual([contract, letter].sort());
    expect(await found('acme termination')).toEqual([contract]);
    expect(await found('termination clause')).toEqual([contract]);
    expect(await found('acme letter')).toEqual([]);
  });

  it('matches whole words and word starts in the text, never the middle of a word', async () => {
    const id = await calls.add({ title: 'Scan' });
    await calls.putText(id, 'Rechnungsnummer 4711 for the CONTRACT with Jürgen Müller.');
    const payslip = await calls.add({ title: 'Payslip' });
    await calls.putText(payslip, 'Gehaltsabrechnung Oktober');

    for (const words of ['rechnung', 'contr', 'contract', 'muller', 'MÜLLER', 'jurgen', '4711']) {
      expect(await found(words)).toEqual([id]);
    }
    expect(await found('nummer')).toEqual([]);
    expect(await found('tract')).toEqual([]);
    expect(await found('abrechnung')).toEqual([]);
  });

  it('never finds a document by a failed reading', async () => {
    const id = await calls.add({ title: 'Locked contract' });
    await calls.putFailedText(id);

    expect(await found('locked')).toEqual([id]);
    expect(await found('locked termination')).toEqual([]);
  });

  it("leaves out trashed documents and another organization's, and lets a Viewer search the text", async () => {
    const kept = await calls.add({ title: 'Kept' });
    const trashed = await calls.add({ title: 'Trashed' });
    const other = await addOtherOrganization(harness.databaseUrl);
    const theirs = await calls.add({ title: 'Theirs' }, other);
    for (const id of [kept, trashed, theirs]) await calls.putText(id, 'The termination clause.');
    await putInTrash(harness.databaseUrl, [trashed], harness.owner, '2026-10-02T09:00:00Z');
    const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer');
    const cookie = await signIn(harness.url, viewer);

    expect(await found('termination')).toEqual([kept]);
    expect(await calls.search('q=termination', cookie)).toMatchObject({
      status: 200,
      body: { items: [{ id: kept }], nextCursor: null },
    });
  });

  /** Uploads a text file as a new document, answering its id. */
  async function uploadText(fileName: string, text: string): Promise<string> {
    const answer = await harness.upload([filePart(fileName, text, 'text/plain')]);
    expect(answer.status).toBe(201);
    return String(answer.body.id);
  }

  /** Adds a text file as a new version of document `id`. */
  async function addTextVersion(id: string, fileName: string, text: string): Promise<void> {
    const answer = await harness.addVersion(id, [filePart(fileName, text, 'text/plain')]);
    expect(answer.status).toBe(201);
  }

  it("searches only the current version's text, never an older one's as a stand-in", async () => {
    const id = await uploadText('Lease.txt', 'harbour');
    await calls.putText(id, 'The harbour lease.');
    await addTextVersion(id, 'Lease.txt', 'meadow');

    // Version 2 is not read yet: only the name finds the document.
    expect(await found('harbour')).toEqual([]);
    expect(await found('lease')).toEqual([id]);

    await calls.putText(id, 'The meadow lease.', 2);
    expect(await found('meadow')).toEqual([id]);
    expect(await found('harbour')).toEqual([]);

    // A failed reading of the current version doesn't bring back the older text either.
    await addTextVersion(id, 'Lease.txt', 'locked');
    await calls.putFailedText(id, 3);
    expect(await found('meadow')).toEqual([]);
    expect(await found('lease')).toEqual([id]);
  });

  it('finds a restored version by its own text once it is read, not the version it replaced', async () => {
    const id = await uploadText('Lease.txt', 'harbour');
    await calls.putText(id, 'The harbour lease.');
    await addTextVersion(id, 'Lease.txt', 'meadow');
    await calls.putText(id, 'The meadow lease.', 2);

    const restored = await harness.restoreVersion(id, 1);
    expect(restored.status).toBe(201);
    expect(await found('meadow')).toEqual([]);
    expect(await found('harbour')).toEqual([]);

    await calls.putText(id, 'The harbour lease.', 3);
    expect(await found('harbour')).toEqual([id]);
    expect(await found('meadow')).toEqual([]);
  });
});

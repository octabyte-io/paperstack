import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { errno, FaultyStorage } from '../testing/faulty-storage.js';
import { logoClient, logoIdOf, solidPng } from '../testing/logos.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('replacing and removing the organization logo when storage or the database fails', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let storage: FaultyStorage;
  const logger = new RecordingLogger();
  const logos = () => logoClient(harness);

  beforeAll(async () => {
    harness = await startUploadHarness({
      logger,
      fileDeletesEveryMs: 200,
      makeStorage: (folder) => (storage = new FaultyStorage(folder)),
    });
  });

  beforeEach(async () => {
    storage.heal();
    await harness.sql('update organizations set logo_id = null');
    await harness.reset();
    logger.entries.length = 0;
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** The storage key of the logo at `logoUrl`. */
  const keyOf = (logoUrl: unknown) => `${harness.owner.organizationId}/logos/${logoIdOf(logoUrl)}`;

  /** Uploads a first logo while nothing fails, and answers its address. */
  async function firstLogo(): Promise<string> {
    const answer = await logos().upload(await solidPng(10, 10));
    expect(answer.status).toBe(200);
    return String(answer.body.logoUrl);
  }

  it('answers an error and changes nothing when the new file cannot be stored', async () => {
    const logoUrl = await firstLogo();
    storage.uploadFailure = errno('EIO');

    const answer = await logos().upload(await solidPng(20, 20));

    expect(answer).toMatchObject({ status: 500, body: { code: 'internal_error' } });
    expect(await logos().logoUrlOfMe()).toBe(logoUrl);
    expect((await logos().fetch(logoUrl)).response.status).toBe(200);
    expect(await harness.storedKeys()).toEqual([keyOf(logoUrl)]);
  });

  /** The files waiting to be deleted, by key. */
  const waitingKeys = async () =>
    (await harness.sql('select key from files_to_delete order by key')).map((row) => row.key);

  it('keeps the save and leaves the old file waiting, logged, until it can be deleted', async () => {
    const oldLogoUrl = await firstLogo();
    storage.deleteFails = true;

    const answer = await logos().upload(await solidPng(20, 20));

    expect(answer.status).toBe(200);
    expect(await logos().logoUrlOfMe()).toBe(answer.body.logoUrl);
    await expect
      .poll(() => logger.at('error'))
      .toContainEqual(expect.stringContaining(`key ${keyOf(oldLogoUrl)}`));
    expect(await harness.storedKeys()).toEqual(
      [keyOf(oldLogoUrl), keyOf(answer.body.logoUrl)].sort(),
    );
    expect(await waitingKeys()).toEqual([keyOf(oldLogoUrl)]);

    storage.heal();
    await expect.poll(() => harness.storedKeys()).toEqual([keyOf(answer.body.logoUrl)]);
    expect(await waitingKeys()).toEqual([]);
  });

  it('removes the logo and leaves its file waiting, logged, until it can be deleted', async () => {
    const logoUrl = await firstLogo();
    storage.deleteFails = true;

    const answer = await logos().remove();

    expect(answer.status).toBe(204);
    expect(await logos().logoUrlOfMe()).toBeNull();
    await expect
      .poll(() => logger.at('error'))
      .toContainEqual(expect.stringContaining(`key ${keyOf(logoUrl)}`));
    expect(await waitingKeys()).toEqual([keyOf(logoUrl)]);

    storage.heal();
    await expect.poll(() => harness.storedKeys()).toEqual([]);
    expect(await waitingKeys()).toEqual([]);
  });

  describe("when the organization's logo cannot be changed in the database", () => {
    beforeEach(async () => {
      await harness.sql(`
        create function refuse_logo_change() returns trigger language plpgsql
        as $$ begin raise exception 'refused by the test'; end $$;
        create trigger refuse_logo_change before update on organizations
        for each row when (old.logo_id is distinct from new.logo_id)
        execute function refuse_logo_change();`);
    });

    afterEach(async () => {
      await harness.sql('drop function refuse_logo_change cascade');
    });

    it('deletes the new file again and answers 500, keeping the old logo', async () => {
      const logoUrl = await firstLogoBeforeTheRule();

      const answer = await logos().upload(await solidPng(20, 20));

      expect(answer).toMatchObject({ status: 500, body: { code: 'internal_error' } });
      expect(await logos().logoUrlOfMe()).toBe(logoUrl);
      expect((await logos().fetch(logoUrl)).response.status).toBe(200);
      expect(await harness.storedKeys()).toEqual([keyOf(logoUrl)]);
    });

    /** A first logo, set while the rule is briefly lifted. */
    async function firstLogoBeforeTheRule(): Promise<string> {
      await harness.sql('alter table organizations disable trigger refuse_logo_change');
      try {
        return await firstLogo();
      } finally {
        await harness.sql('alter table organizations enable trigger refuse_logo_change');
      }
    }
  });
});

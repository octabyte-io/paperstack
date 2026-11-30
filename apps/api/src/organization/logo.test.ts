import { randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recordedEntries } from '../testing/audit.js';
import { logoClient, logoIdOf, solidImage, solidPng } from '../testing/logos.js';
import { type Part, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

/** A `400 validation_failed` answer naming `file` (with any message). */
const refusedOnFile = {
  status: 400,
  body: {
    code: 'validation_failed',
    errors: [{ field: 'file', message: expect.any(String) as unknown }],
  },
};

/** The answer to a role that may not change the organization's settings. */
const notAllowed = {
  type: 'about:blank',
  title: 'Forbidden',
  status: 403,
  code: 'not_allowed',
  detail: "Your role doesn't allow this.",
};

/** An image being built with sharp. */
type Image = ReturnType<typeof sharp>;

describe('the organization logo (PUT, DELETE and GET /api/v1/organization/logo)', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;

  beforeAll(async () => {
    harness = await startUploadHarness();
  });

  beforeEach(async () => {
    await harness.sql('update organizations set logo_id = null');
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  const client = () => logoClient(harness);
  const putLogo = (parts: Part[], cookie?: string) => client().put(parts, cookie);
  const upload = (bytes: Buffer | string, cookie?: string) => client().upload(bytes, cookie);
  const removeLogo = (cookie?: string) => client().remove(cookie);
  const logoUrlOfMe = (cookie?: string) => client().logoUrlOfMe(cookie);
  const fetchLogo = (logoUrl: string, cookie?: string) => client().fetch(logoUrl, cookie);

  /** Uploads `bytes` and reads back the stored logo's facts as sharp sees them. */
  async function storedLogo(bytes: Buffer | string) {
    const answer = await upload(bytes);
    expect(answer.status).toBe(200);
    const { response, bytes: logo } = await fetchLogo(String(answer.body.logoUrl));
    expect(response.status).toBe(200);
    return { logo, metadata: await sharp(logo).metadata() };
  }

  it('turns an uploaded PNG into the logo, named by /me and the answer, never enlarged', async () => {
    expect(await logoUrlOfMe()).toBeNull();

    const answer = await upload(await solidPng(100, 50));

    expect(answer).toEqual({
      status: 200,
      body: {
        id: harness.owner.organizationId,
        name: 'Acme Docs',
        slug: 'acme-docs',
        logoUrl: expect.stringMatching(/^\/api\/v1\/organization\/logo\/[0-9a-f-]{36}$/) as unknown,
        defaultLevel: 'delete',
      },
    });
    expect(await logoUrlOfMe()).toBe(answer.body.logoUrl);
    const { metadata } = await storedLogo(await solidPng(100, 50));
    expect(metadata).toMatchObject({ format: 'png', width: 100, height: 50 });
  });

  it.each([
    ['PNG', (image: Image) => image.png()],
    ['JPEG', (image: Image) => image.jpeg()],
    ['WebP', (image: Image) => image.webp()],
    ['GIF', (image: Image) => image.gif()],
  ])('stores a %s as a PNG shrunk to fit inside 512 px', async (_, encode) => {
    const { metadata } = await storedLogo(await encode(solidImage(1200, 900)).toBuffer());

    expect(metadata).toMatchObject({ format: 'png', width: 512, height: 384 });
  });

  it('keeps transparency', async () => {
    const { logo } = await storedLogo(await solidImage(40, 20, 0.5).png().toBuffer());

    const { data, info } = await sharp(logo).raw().toBuffer({ resolveWithObject: true });
    expect(info.channels).toBe(4);
    expect(data[3]).toBeCloseTo(128, -1);
  });

  it("drops a JPEG's EXIF", async () => {
    const jpeg = await solidImage(64, 64)
      .jpeg()
      .withExif({ IFD0: { Copyright: 'Ann Lee', ImageDescription: 'At home' } })
      .toBuffer();
    expect((await sharp(jpeg).metadata()).exif).toBeDefined();

    const { metadata } = await storedLogo(jpeg);

    expect(metadata.exif).toBeUndefined();
  });

  it('renders an SVG holding a script and an onload to a plain PNG', async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60" onload="alert(1)">
      <script>alert(document.cookie)</script>
      <rect width="120" height="60" fill="#c82828"/>
    </svg>`;

    const { logo, metadata } = await storedLogo(svg);

    expect(metadata).toMatchObject({ format: 'png', width: 120, height: 60 });
    expect(logo.toString('latin1')).not.toMatch(/script|onload|svg/i);
  });

  it('keeps only the first frame of an animated GIF', async () => {
    const frame = (r: number, b: number) =>
      sharp({ create: { width: 30, height: 20, channels: 3, background: { r, g: 0, b } } })
        .png()
        .toBuffer();
    const gif = await sharp([await frame(255, 0), await frame(0, 255)], {
      join: { animated: true },
    })
      .gif()
      .toBuffer();
    expect((await sharp(gif).metadata()).pages).toBe(2);

    const { logo, metadata } = await storedLogo(gif);

    expect(metadata).toMatchObject({ format: 'png', width: 30, height: 20 });
    expect(metadata.pages).toBeUndefined();
    const { data } = await sharp(logo).raw().toBuffer({ resolveWithObject: true });
    expect([data[0], data[2]]).toEqual([255, 0]);
  });

  it('refuses an image of over 40 million pixels on file', async () => {
    const huge = await sharp({
      create: { width: 8000, height: 6000, channels: 3, background: '#c82828' },
    })
      .png()
      .toBuffer();
    expect(huge.length).toBeLessThan(5 * 1024 * 1024);

    expect(await upload(huge)).toMatchObject(refusedOnFile);
    expect(await logoUrlOfMe()).toBeNull();
  });

  it('answers 413 logo_too_large to a file of 5 MB and 1 byte', async () => {
    expect(await upload(randomBytes(5 * 1024 * 1024 + 1))).toEqual({
      status: 413,
      body: {
        type: 'about:blank',
        title: 'Payload Too Large',
        status: 413,
        code: 'logo_too_large',
        detail: 'The largest logo you can upload is 5 MB.',
      },
    });
    expect(await harness.storedKeys()).toEqual([]);
  });

  it('answers 413 logo_too_large at once to an announced length over 5 MB', async () => {
    const response = await fetch(`${harness.url}/api/v1/organization/logo`, {
      method: 'PUT',
      headers: {
        cookie: harness.cookie,
        'content-type': 'multipart/form-data; boundary=paperstack-test-boundary',
      },
      body: randomBytes(6 * 1024 * 1024),
    });

    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ code: 'logo_too_large' });
  });

  it.each([
    ['a text file named logo.png', () => Promise.resolve('Not a picture at all.')],
    [
      'a PNG cut off halfway',
      async () => {
        const png = await sharp(randomBytes(200 * 200 * 3), {
          raw: { width: 200, height: 200, channels: 3 },
        })
          .png()
          .toBuffer();
        return png.subarray(0, png.length / 2);
      },
    ],
  ])('refuses %s on file', async (_, makeFile) => {
    expect(await upload(await makeFile())).toMatchObject(refusedOnFile);
    expect(await logoUrlOfMe()).toBeNull();
    expect(await harness.storedKeys()).toEqual([]);
  });

  it('refuses a form without a file on file', async () => {
    expect(await putLogo([{ name: 'other', body: 'x' }])).toMatchObject(refusedOnFile);
  });

  it('serves the logo with exactly the PNG, safety and caching headers', async () => {
    const answer = await upload(await solidPng(10, 10));

    const { response } = await fetchLogo(String(answer.body.logoUrl));

    expect(response.status).toBe(200);
    expect({
      'content-type': response.headers.get('content-type'),
      'content-disposition': response.headers.get('content-disposition'),
      'x-content-type-options': response.headers.get('x-content-type-options'),
      'content-security-policy': response.headers.get('content-security-policy'),
      'cross-origin-resource-policy': response.headers.get('cross-origin-resource-policy'),
      'cache-control': response.headers.get('cache-control'),
    }).toEqual({
      'content-type': 'image/png',
      'content-disposition': 'inline',
      'x-content-type-options': 'nosniff',
      'content-security-policy': 'sandbox',
      'cross-origin-resource-policy': 'same-origin',
      'cache-control': 'private, max-age=31536000, immutable',
    });
  });

  it('gives each replace a new address, keeps only the new file and forgets the old address', async () => {
    const first = await upload(await solidPng(10, 10));
    const second = await upload(await solidPng(20, 20));

    expect(second.body.logoUrl).not.toBe(first.body.logoUrl);
    expect(await logoUrlOfMe()).toBe(second.body.logoUrl);
    expect((await fetchLogo(String(first.body.logoUrl))).response.status).toBe(404);
    // The old file waits to be deleted, then the background clean-up deletes it.
    await expect
      .poll(() => harness.storedKeys())
      .toEqual([`${harness.owner.organizationId}/logos/${logoIdOf(second.body.logoUrl)}`]);
  });

  it('removes the logo: /me names none, the old address answers 404 and no file remains', async () => {
    const answer = await upload(await solidPng(10, 10));

    expect(await removeLogo()).toEqual({ status: 204, body: undefined });

    expect(await logoUrlOfMe()).toBeNull();
    expect((await fetchLogo(String(answer.body.logoUrl))).response.status).toBe(404);
    await expect.poll(() => harness.storedKeys()).toEqual([]);
  });

  it('records organization.logo_changed for each replace and organization.logo_removed once, not for a refused file or removing no logo', async () => {
    await removeLogo();
    await upload(await solidPng(10, 10));
    await upload('not an image');
    await upload(await solidPng(20, 20));
    await removeLogo();
    await removeLogo();

    const subject = { kind: 'organization', id: harness.owner.organizationId, name: 'Acme Docs' };
    expect(await recordedEntries(harness.url, harness.cookie)).toEqual([
      { activity: 'organization.logo_removed', subject, details: {} },
      { activity: 'organization.logo_changed', subject, details: {} },
      { activity: 'organization.logo_changed', subject, details: {} },
    ]);
  });

  it('answers 204 to removing when there is no logo', async () => {
    expect(await removeLogo()).toEqual({ status: 204, body: undefined });
    expect(await logoUrlOfMe()).toBeNull();
  });

  it('leaves exactly one logo file, the current one, after two replaces sent at once', async () => {
    const [first, second] = await Promise.all([
      upload(await solidPng(10, 10)),
      upload(await solidPng(20, 20)),
    ]);

    expect([first.status, second.status]).toEqual([200, 200]);
    const logoUrl = await logoUrlOfMe();
    expect((await fetchLogo(String(logoUrl))).response.status).toBe(200);
    await expect
      .poll(() => harness.storedKeys())
      .toEqual([`${harness.owner.organizationId}/logos/${logoIdOf(logoUrl)}`]);
  });

  it.each([
    ['a made-up id', '/api/v1/organization/logo/01900000-0000-7000-8000-000000000000'],
    ['a malformed id', '/api/v1/organization/logo/abc'],
  ])('answers 404 logo_not_found to %s', async (_, address) => {
    await upload(await solidPng(10, 10));

    const { response, bytes } = await fetchLogo(address);

    expect(response.status).toBe(404);
    expect(JSON.parse(bytes.toString())).toMatchObject({ code: 'logo_not_found' });
  });

  it("answers 404 logo_not_found when the current logo's file was removed from storage", async () => {
    const answer = await upload(await solidPng(10, 10));
    await rm(`${harness.storageFolder}/${harness.owner.organizationId}/logos`, {
      recursive: true,
    });

    const { response, bytes } = await fetchLogo(String(answer.body.logoUrl));

    expect(response.status).toBe(404);
    expect(JSON.parse(bytes.toString())).toMatchObject({ code: 'logo_not_found' });
  });

  it('answers 401 not_signed_in to a signed-out fetch', async () => {
    const answer = await upload(await solidPng(10, 10));

    const { response, bytes } = await fetchLogo(String(answer.body.logoUrl), '');

    expect(response.status).toBe(401);
    expect(JSON.parse(bytes.toString())).toMatchObject({ code: 'not_signed_in' });
  });

  describe('roles', () => {
    const cookies = {} as Record<'admin' | 'member' | 'viewer', string>;

    beforeAll(async () => {
      for (const role of ['admin', 'member', 'viewer'] as const) {
        const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, role, {
          email: `${role}@example.com`,
        });
        cookies[role] = await signIn(harness.url, person);
      }
    });

    it('lets an Admin replace and remove the logo', async () => {
      const answer = await upload(await solidPng(10, 10), cookies.admin);

      expect(answer.status).toBe(200);
      expect(await logoUrlOfMe()).toBe(answer.body.logoUrl);
      expect((await removeLogo(cookies.admin)).status).toBe(204);
      expect(await logoUrlOfMe()).toBeNull();
    });

    it.each(['member', 'viewer'] as const)(
      'lets a %s fetch the logo but neither replace nor remove it',
      async (role) => {
        const answer = await upload(await solidPng(10, 10));

        expect(await logoUrlOfMe(cookies[role])).toBe(answer.body.logoUrl);
        expect((await fetchLogo(String(answer.body.logoUrl), cookies[role])).response.status).toBe(
          200,
        );
        expect(await upload(await solidPng(20, 20), cookies[role])).toEqual({
          status: 403,
          body: notAllowed,
        });
        expect(await removeLogo(cookies[role])).toEqual({ status: 403, body: notAllowed });
        expect(await logoUrlOfMe()).toBe(answer.body.logoUrl);
      },
    );
  });
});

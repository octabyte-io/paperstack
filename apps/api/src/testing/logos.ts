import sharp from 'sharp';
import { filePart, multipart, type Part } from './upload-harness.js';

/** An api answer with its JSON body (`undefined` when it has none). */
export interface LogoAnswer {
  status: number;
  body: Record<string, unknown>;
}

/** A solid red `width`×`height` image to encode, opaque unless `alpha` says. */
export function solidImage(width: number, height: number, alpha = 1) {
  return sharp({
    create: { width, height, channels: 4, background: { r: 200, g: 40, b: 40, alpha } },
  });
}

/** A solid `width`×`height` PNG. */
export const solidPng = (width: number, height: number) =>
  solidImage(width, height).png().toBuffer();

/** The organization logo's endpoints, called over HTTP as the person `cookie` signs in (by default). */
export function logoClient(api: { url: string; cookie: string }) {
  async function answer(response: Response): Promise<LogoAnswer> {
    const text = await response.text();
    return {
      status: response.status,
      body: (text ? JSON.parse(text) : undefined) as LogoAnswer['body'],
    };
  }

  return {
    /** Sends `parts` to `PUT /api/v1/organization/logo`. */
    async put(parts: Part[], cookie = api.cookie): Promise<LogoAnswer> {
      const { body, contentType } = multipart(parts);
      const response = await fetch(`${api.url}/api/v1/organization/logo`, {
        method: 'PUT',
        headers: { cookie, 'content-type': contentType },
        body,
      });
      return answer(response);
    },

    /** Uploads `bytes` as the logo (named `logo.png`, sent as `image/png`). */
    upload(bytes: Buffer | string, cookie = api.cookie): Promise<LogoAnswer> {
      return this.put([filePart('logo.png', bytes, 'image/png')], cookie);
    },

    /** Sends `DELETE /api/v1/organization/logo`. */
    async remove(cookie = api.cookie): Promise<LogoAnswer> {
      const response = await fetch(`${api.url}/api/v1/organization/logo`, {
        method: 'DELETE',
        headers: { cookie },
      });
      return answer(response);
    },

    /** The logo address `/me` names, or `null`. */
    async logoUrlOfMe(cookie = api.cookie): Promise<string | null> {
      const response = await fetch(`${api.url}/api/v1/me`, { headers: { cookie } });
      const me = (await response.json()) as { organization: { logoUrl: string | null } };
      return me.organization.logoUrl;
    },

    /** Fetches the logo at `logoUrl` and answers its bytes. */
    async fetch(logoUrl: string, cookie = api.cookie) {
      const response = await fetch(`${api.url}${logoUrl}`, { headers: { cookie } });
      return { response, bytes: Buffer.from(await response.arrayBuffer()) };
    },
  };
}

/** The logo id at the end of a logo address. */
export const logoIdOf = (logoUrl: unknown) => String(logoUrl).split('/').pop() ?? '';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DefaultLevel } from '../default-level';
import { createApiClient } from '../lib/api/client';
import { type OrganizationDraft, saveOrganization } from '../organization-form-state';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

const jane = {
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com' },
  membership: { id: 'm1', organizationId: 'o1', role: 'owner' },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can: [
    'documents.view',
    'documents.download',
    'documents.upload',
    'team.view',
    'organization.editSettings',
    'organization.export',
    'email.sendTest',
  ],
};

const lina = {
  ...jane,
  user: { id: 'u2', name: 'Lina Park', email: 'lina@acme.com' },
  membership: { id: 'm2', organizationId: 'o1', role: 'member' },
  can: ['documents.view', 'documents.download', 'documents.upload'],
};

const acme = {
  id: '6f1c2a40-0000-4000-8000-000000000001',
  name: 'Acme Inc.',
  slug: 'acme-inc',
  logoUrl: null as string | null,
  defaultLevel: 'delete' as DefaultLevel,
};

const logoUrl = '/api/v1/organization/logo/7a1c2a40-0000-4000-8000-000000000002';

const pickedLogo = () =>
  ({
    kind: 'picked',
    file: new File([new Uint8Array([137, 80, 78, 71])], 'logo.png', { type: 'image/png' }),
    previewUrl: 'data:image/png;base64,iVBORw==',
  }) as const;

/** An api problem answer for `status` and `code`, with any `extra` fields. */
const problem = (status: number, code: string, extra: object = {}) => ({
  status,
  body: JSON.stringify({
    type: 'about:blank',
    title: 'Problem',
    status,
    detail: 'Something the api said.',
    code,
    ...extra,
  }),
});

/** The text of the first element matching `pattern` (tags stripped), or ''. */
function textOf(html: string, pattern: RegExp): string {
  return (pattern.exec(html)?.[1] ?? '')
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

describe('the Settings › Organization page at /settings/organization', () => {
  let api: FakeApi;
  let web: RunningWeb;

  /** Opens `path` as the signed-in user, the api answering `GET /organization` with `organization`. */
  async function open(path = '/settings/organization', organization: object = acme) {
    api.answer('/api/v1/organization', { status: 200, body: JSON.stringify(organization) });
    const response = await fetch(`${web.url}${path}`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    const html = await response.text();
    return {
      response,
      html,
      main: textOf(html, /<main[^>]*>(.*?)<\/main>/s),
      sidebar: /<aside[^>]*>(.*?)<\/aside>/s.exec(html)?.[1] ?? '',
    };
  }

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.answerMe(jane);
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it('links Settings in the sidebar to the Organization page, marked current on it', async () => {
    const onDocuments = await open('/');
    const onSettings = await open();

    expect(onDocuments.sidebar).toMatch(
      /<a(?=[^>]*href="\/settings\/organization")[^>]*>.*?Settings/s,
    );
    expect(onSettings.sidebar).toMatch(
      /<a(?=[^>]*href="\/settings\/organization")(?=[^>]*aria-current="page")[^>]*>.*?Settings/s,
    );
  });

  it('opens under its own title with the Settings trail, title and description', async () => {
    const { response, html, main } = await open();

    expect(response.status).toBe(200);
    expect(html).toContain('<title>Organization settings · PaperStack</title>');
    expect(main).toContain(
      'Settings Organization The name and logo everyone in your organization sees in PaperStack.',
    );
  });

  it('offers an Owner or Admin to export the whole organization, below the form', async () => {
    const { main } = await open();

    expect(main).toMatch(
      /Save changes.*Export whole organization One ZIP with every document.*Export whole organization…/s,
    );
  });

  it('leaves the whole-organization export out for a role without it', async () => {
    api.answerMe({ ...jane, can: jane.can.filter((action) => action !== 'organization.export') });
    try {
      const { main } = await open();

      expect(main).toContain('Save changes');
      expect(main).not.toContain('Export whole organization');
    } finally {
      api.answerMe(jane);
    }
  });

  it('lists the Organization and Email sections, Organization current, and no People', async () => {
    const { html } = await open();
    const sections = /<ul[^>]*aria-label="Settings sections"[^>]*>(.*?)<\/ul>/s.exec(html)?.[1];

    expect(textOf(sections ?? '', /(.*)/s)).toBe('Organization Email');
    expect(sections).toMatch(
      /<a(?=[^>]*href="\/settings\/organization")(?=[^>]*aria-current="page")/,
    );
    expect(sections).toMatch(/<a[^>]*href="\/settings\/email"/);
    expect(sections).not.toContain('People');
  });

  it('leaves Email out of the section list for a role whose Email page shows "no access"', async () => {
    api.answerMe({ ...jane, can: jane.can.filter((action) => action !== 'email.sendTest') });
    const { html } = await open();
    api.answerMe(jane);
    const sections = /<ul[^>]*aria-label="Settings sections"[^>]*>(.*?)<\/ul>/s.exec(html)?.[1];

    expect(textOf(sections ?? '', /(.*)/s)).toBe('Organization');
  });

  it('shows the form with the letter tile, the name and the slug the api has', async () => {
    const { html, main } = await open();
    const form = /<main[^>]*>.*?<form[^>]*>(.*?)<\/form>/s.exec(html)?.[1] ?? '';

    expect(form).toMatch(/<span aria-hidden="true"[^>]*>A<\/span>/);
    expect(form).toMatch(/<input[^>]*name="name"[^>]*value="Acme Inc."/);
    expect(form).toMatch(/<input[^>]*name="slug"[^>]*value="acme-inc"/);
    expect(form).toMatch(/<input(?=[^>]*name="name")(?=[^>]*required)(?=[^>]*maxlength="100")/i);
    expect(main).toContain('Shown in the top bar for everyone. 1 to 100 characters.');
    expect(main).toContain(
      'A short, web-friendly name for your organization. Lowercase letters, numbers and dashes. Not used anywhere yet; kept for future features.',
    );
    expect(form).toMatch(/<button[^>]*>.*?Save changes/s);
    expect(form).toMatch(/<button[^>]*>.*?Discard/s);
  });

  it('shows the Default level for everyone, its help, the chosen level and what everyone can do', async () => {
    const { html } = await open('/settings/organization', { ...acme, defaultLevel: 'upload' });
    const section = textOf(html, /<fieldset[^>]*>(.*?Default level for everyone.*?)<\/fieldset>/s);
    const checklist = /<ul[^>]*aria-label="Everyone can…"[^>]*>(.*?)<\/ul>/s.exec(html)?.[1] ?? '';

    expect(section).toContain(
      "Default level for everyone What everyone gets in a folder that doesn't name them. Naming someone on a folder replaces it there, higher or lower. The Owner and Admins always have every level.",
    );
    expect(html).toMatch(/<button[^>]*aria-label="Default level: Can upload"/);
    expect(section).toContain('Everyone can…');
    expect(textOf(checklist, /(.*)/s)).toBe(
      'Open and preview documents : allowed Download files : allowed Upload new documents : allowed Rename and change details, upload new versions, make subfolders : not allowed Move documents out and send them to the trash : not allowed',
    );
    expect(section).toContain('Roles still apply: Viewers never go past downloading.');
  });

  it('shows the current logo when the organization has one', async () => {
    const { html } = await open('/settings/organization', {
      ...acme,
      logoUrl: '/api/v1/organization/logo/7a1c2a40-0000-4000-8000-000000000002',
    });
    const form = /<main[^>]*>.*?<form[^>]*>(.*?)<\/form>/s.exec(html)?.[1] ?? '';

    expect(form).toMatch(
      /<img[^>]*src="\/api\/v1\/organization\/logo\/7a1c2a40-0000-4000-8000-000000000002"/,
    );
  });

  it('offers Upload, the file types and the letter-tile note when there is no logo', async () => {
    const { html, main } = await open();
    const form = /<main[^>]*>.*?<form[^>]*>(.*?)<\/form>/s.exec(html)?.[1] ?? '';

    expect(form).toMatch(/<button[^>]*>\s*(<[^>]*>)*\s*Upload/s);
    expect(main).not.toContain('Replace');
    expect(main).not.toContain('Remove');
    expect(form).toMatch(
      /<input(?=[^>]*type="file")(?=[^>]*accept="image\/png,image\/jpeg,image\/webp,image\/gif,image\/svg\+xml")/,
    );
    expect(main).toContain('PNG, JPEG, WebP, GIF or SVG, up to 5 MB. Square works best.');
    expect(main).toContain('Without a logo, the first letter of the name is shown.');
    expect(main).not.toContain('Not saved');
  });

  it('offers Replace and Remove when there is a logo', async () => {
    const { html, main } = await open('/settings/organization', {
      ...acme,
      logoUrl: '/api/v1/organization/logo/7a1c2a40-0000-4000-8000-000000000002',
    });
    const form = /<main[^>]*>.*?<form[^>]*>(.*?)<\/form>/s.exec(html)?.[1] ?? '';

    expect(form).toMatch(/<button[^>]*>\s*(<[^>]*>)*\s*Replace/s);
    expect(form).toMatch(/<button[^>]*>\s*(<[^>]*>)*\s*Remove/s);
    expect(main).not.toContain('Without a logo, the first letter of the name is shown.');
  });

  it('previews how everyone sees it, in light and dark side by side', async () => {
    const { html } = await open();
    const preview =
      /<section[^>]*>((?:(?!<section).)*?How everyone sees it.*?)<\/section>/s.exec(html)?.[1] ??
      '';

    expect(textOf(preview, /(.*)/s)).toBe(
      'How everyone sees it A Acme Inc. PaperStack A Acme Inc. PaperStack',
    );
    expect(preview).toMatch(/class="light /);
    expect(preview).toMatch(/class="dark /);
  });

  it('asks the api for the organization as the visitor', async () => {
    await open();
    const asked = api.received.filter(({ url }) => url === '/api/v1/organization').at(-1);

    expect(asked?.method).toBe('GET');
    expect(asked?.headers.cookie).toBe(api.cookie);
  });

  it("says so when the api can't tell the organization", async () => {
    api.answer('/api/v1/organization', { status: 500, body: '{"code":"internal_error"}' });
    const response = await fetch(`${web.url}/settings/organization`, {
      headers: { cookie: api.cookie },
    });

    expect(textOf(await response.text(), /<main[^>]*>(.*?)<\/main>/s)).toContain(
      'The organization settings could not be loaded',
    );
  });

  it('shows the "no access" screen when the api refuses', async () => {
    api.answer('/api/v1/organization', { status: 403, body: '{"code":"not_allowed"}' });
    const response = await fetch(`${web.url}/settings/organization`, {
      headers: { cookie: api.cookie },
    });
    const main = textOf(await response.text(), /<main[^>]*>(.*?)<\/main>/s);

    expect(main).toContain("You don't have access to this page");
    expect(main).not.toContain('Save changes');
  });

  describe('for someone who may not edit organization settings', () => {
    beforeAll(() => {
      api.answerMe(lina);
    });

    afterAll(() => {
      api.answerMe(jane);
    });

    it('leaves Settings out of the sidebar', async () => {
      const { sidebar } = await open('/');

      expect(textOf(sidebar, /(.*)/s)).toContain('Documents');
      expect(sidebar).not.toContain('Settings');
    });

    it('shows the shared "no access" screen, without asking the api', async () => {
      const asked = api.received.length;
      const { response, html, main } = await open();

      expect(response.status).toBe(200);
      expect(main).toContain("You don't have access to this page");
      expect(html).toMatch(/<main[^>]*>.*<a[^>]*href="\/"[^>]*>Go to documents<\/a>/s);
      expect(main).not.toContain('Save changes');
      expect(main).not.toContain('acme-inc');
      expect(main).not.toContain('Export whole organization');
      expect(api.received.slice(asked).filter(({ url }) => url === '/api/v1/organization')).toEqual(
        [],
      );
    });
  });

  describe('saving', () => {
    // These tests read the HTML the server renders and run no browser script, so they can't press
    // Save. They run what Save runs (the form's save) through this web's own `/api` forwarding to
    // the fake api, as the browser does, and check what the api got and what the form is told to
    // show. Drawing that outcome (the red box, each field's message, the toast) stays with the
    // form's React code, and the in-place `not_allowed` refresh with the shared browser client
    // (tested with it); the smoke run's browser test presses Save for real.

    /** Saves `draft` over `saved` through the web; what the api received, in order, and the outcome. */
    async function save(draft: OrganizationDraft, saved = acme) {
      const from = api.received.length;
      const outcome = await saveOrganization(saved, draft, createApiClient(web.url));
      const sent = api.received.slice(from).map(({ method, url, headers, body }) => {
        const call = `${method} ${url}`;
        if (headers['content-type']?.startsWith('multipart/form-data'))
          return { call, file: /name="file"; filename="([^"]*)"/.exec(body)?.[1] };
        return body === '' ? { call } : { call, body: JSON.parse(body) as unknown };
      });
      return { outcome, sent };
    }

    /** Makes the logo calls answer `answer`, or like an unknown address when left out. */
    function answerLogo(answer: { status: number; body: string } = problem(404, 'not_found')) {
      api.answer('/api/v1/organization/logo', answer);
    }

    it('sends only what changed, the name and slug before the logo', async () => {
      const renamed = { ...acme, name: 'Acme Docs' };
      api.answer('/api/v1/organization', { status: 200, body: JSON.stringify(renamed) });
      answerLogo({ status: 200, body: JSON.stringify({ ...renamed, logoUrl }) });

      const { outcome, sent } = await save({
        name: 'Acme Docs',
        slug: 'acme-inc',
        defaultLevel: 'delete',
        logo: pickedLogo(),
      });

      expect(sent).toEqual([
        { call: 'PATCH /api/v1/organization', body: { name: 'Acme Docs' } },
        { call: 'PUT /api/v1/organization/logo', file: 'logo.png' },
      ]);
      expect(outcome).toEqual({ kind: 'saved', organization: { ...renamed, logoUrl } });
    });

    it('sends the Default level with the name in one call', async () => {
      const changed = { ...acme, name: 'Acme Docs', defaultLevel: 'view' as const };
      api.answer('/api/v1/organization', { status: 200, body: JSON.stringify(changed) });

      const { outcome, sent } = await save({
        name: 'Acme Docs',
        slug: 'acme-inc',
        defaultLevel: 'view',
        logo: { kind: 'kept' },
      });

      expect(sent).toEqual([
        {
          call: 'PATCH /api/v1/organization',
          body: { name: 'Acme Docs', defaultLevel: 'view' },
        },
      ]);
      expect(outcome).toEqual({ kind: 'saved', organization: changed });
    });

    it('says the default level was saved when the logo then fails', async () => {
      const changed = { ...acme, defaultLevel: 'edit' as const };
      api.answer('/api/v1/organization', { status: 200, body: JSON.stringify(changed) });
      answerLogo(problem(500, 'internal_error'));

      const { outcome } = await save({
        name: 'Acme Inc.',
        slug: 'acme-inc',
        defaultLevel: 'edit',
        logo: pickedLogo(),
      });

      expect(outcome).toMatchObject({
        kind: 'failed',
        organization: changed,
        state: { banner: { title: 'The default level was saved; the logo was not' } },
      });
    });

    it('sends only the logo call when only the logo changed', async () => {
      answerLogo({ status: 200, body: JSON.stringify({ ...acme, logoUrl }) });
      const picked = await save({
        name: 'Acme Inc.',
        slug: 'acme-inc',
        defaultLevel: 'delete',
        logo: pickedLogo(),
      });
      answerLogo({ status: 204, body: '' });
      const removed = await save(
        { name: 'Acme Inc.', slug: 'acme-inc', defaultLevel: 'delete', logo: { kind: 'removed' } },
        { ...acme, logoUrl },
      );

      expect(picked.sent).toEqual([{ call: 'PUT /api/v1/organization/logo', file: 'logo.png' }]);
      expect(removed.sent).toEqual([{ call: 'DELETE /api/v1/organization/logo' }]);
      expect(removed.outcome).toEqual({ kind: 'saved', organization: acme });
    });

    it("counts the things to fix with each field's message from the api, and keeps the logo unsent", async () => {
      api.answer(
        '/api/v1/organization',
        problem(400, 'validation_failed', {
          errors: [
            { field: 'name', message: 'Must be at most 100 characters.' },
            { field: 'slug', message: 'This slug is already taken.' },
          ],
        }),
      );

      const { outcome, sent } = await save({
        name: 'A'.repeat(101),
        slug: 'taken',
        defaultLevel: 'delete',
        logo: pickedLogo(),
      });

      expect(sent.map(({ call }) => call)).toEqual(['PATCH /api/v1/organization']);
      expect(outcome).toEqual({
        kind: 'failed',
        state: {
          fieldErrors: {
            name: 'Must be at most 100 characters.',
            slug: 'This slug is already taken.',
          },
          banner: { title: '2 things to fix before saving' },
        },
      });
    });

    it('shows a 413 under Logo', async () => {
      answerLogo(
        problem(413, 'logo_too_large', { detail: 'The largest logo you can upload is 5 MB.' }),
      );

      const { outcome } = await save({
        name: 'Acme Inc.',
        slug: 'acme-inc',
        defaultLevel: 'delete',
        logo: pickedLogo(),
      });

      expect(outcome).toEqual({
        kind: 'failed',
        state: {
          fieldErrors: { logo: 'The largest logo you can upload is 5 MB.' },
          banner: { title: '1 thing to fix before saving' },
        },
      });
    });

    it('says the name and slug were saved when the logo then fails', async () => {
      const renamed = { ...acme, name: 'Acme Docs', slug: 'acme-docs' };
      api.answer('/api/v1/organization', { status: 200, body: JSON.stringify(renamed) });
      answerLogo(
        problem(400, 'validation_failed', {
          errors: [{ field: 'file', message: "Couldn't read this file as an image." }],
        }),
      );

      const { outcome } = await save({
        name: 'Acme Docs',
        slug: 'acme-docs',
        defaultLevel: 'delete',
        logo: pickedLogo(),
      });

      expect(outcome).toEqual({
        kind: 'failed',
        organization: renamed,
        state: {
          fieldErrors: { logo: "Couldn't read this file as an image." },
          banner: {
            title: 'The name and slug were saved; the logo was not',
            text: '1 thing to fix before saving the logo again.',
          },
        },
      });
    });

    it('names only what was saved when the logo fails after the name', async () => {
      const renamed = { ...acme, name: 'Acme Docs' };
      api.answer('/api/v1/organization', { status: 200, body: JSON.stringify(renamed) });
      answerLogo(problem(500, 'internal_error'));

      const { outcome } = await save({
        name: 'Acme Docs',
        slug: 'acme-inc',
        defaultLevel: 'delete',
        logo: pickedLogo(),
      });

      expect(outcome).toEqual({
        kind: 'failed',
        organization: renamed,
        state: {
          fieldErrors: {},
          banner: {
            title: 'The name was saved; the logo was not',
            text: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
          },
        },
      });
    });

    it("says the role doesn't allow it on not_allowed", async () => {
      api.answer('/api/v1/organization', problem(403, 'not_allowed'));

      const { outcome } = await save({
        name: 'Acme Docs',
        slug: 'acme-inc',
        defaultLevel: 'delete',
        logo: { kind: 'kept' },
      });

      expect(outcome).toEqual({
        kind: 'failed',
        state: { fieldErrors: {}, banner: { title: "Your role doesn't allow this." } },
      });
    });
  });
});

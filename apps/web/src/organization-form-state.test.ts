import { describe, expect, it } from 'vitest';
import {
  changesToSave,
  hasUnsavedChanges,
  logoPickProblem,
  organizationProblemToFormState,
} from './organization-form-state';

const saved = {
  id: '6f1c2a40-0000-4000-8000-000000000001',
  name: 'Acme Inc.',
  slug: 'acme-inc',
  logoUrl: null,
  defaultLevel: 'delete',
} as const;

const logoUrl = '/api/v1/organization/logo/7a1c2a40-0000-4000-8000-000000000002';
const kept = { kind: 'kept' } as const;
const removed = { kind: 'removed' } as const;
const picked = () =>
  ({
    kind: 'picked',
    file: new File([new Uint8Array([137, 80, 78, 71])], 'logo.png', { type: 'image/png' }),
    previewUrl: 'data:image/png;base64,iVBORw==',
  }) as const;

const problem = (status: number, code: string, extra: object = {}) => ({
  type: 'about:blank',
  title: 'Problem',
  status,
  detail: 'Something the api said.',
  code,
  ...extra,
});

const fileRefused = problem(400, 'validation_failed', {
  errors: [{ field: 'file', message: "Couldn't read this file as an image." }],
});

describe('what a save of the organization settings sends', () => {
  it('sends only the name when only the name changed', () => {
    expect(
      changesToSave(saved, {
        name: 'Acme Docs',
        slug: 'acme-inc',
        defaultLevel: 'delete',
        logo: kept,
      }),
    ).toEqual({
      name: 'Acme Docs',
    });
  });

  it('sends only the slug when only the slug changed', () => {
    expect(
      changesToSave(saved, { name: 'Acme Inc.', slug: 'acme', defaultLevel: 'delete', logo: kept }),
    ).toEqual({
      slug: 'acme',
    });
  });

  it('sends both when both changed, and nothing when nothing did', () => {
    expect(
      changesToSave(saved, { name: 'Acme Docs', slug: 'acme', defaultLevel: 'delete', logo: kept }),
    ).toEqual({
      name: 'Acme Docs',
      slug: 'acme',
    });
    expect(
      changesToSave(saved, {
        name: 'Acme Inc.',
        slug: 'acme-inc',
        defaultLevel: 'delete',
        logo: kept,
      }),
    ).toEqual({});
  });

  it('sends the Default level when it changed, and counts it as an unsaved change', () => {
    const draft = {
      name: 'Acme Inc.',
      slug: 'acme-inc',
      defaultLevel: 'view',
      logo: kept,
    } as const;

    expect(changesToSave(saved, draft)).toEqual({ defaultLevel: 'view' });
    expect(hasUnsavedChanges(saved, draft)).toBe(true);
  });

  it('counts a picked or removed logo as an unsaved change', () => {
    const same = { name: 'Acme Inc.', slug: 'acme-inc', defaultLevel: 'delete' } as const;

    expect(hasUnsavedChanges(saved, { ...same, logo: kept })).toBe(false);
    expect(hasUnsavedChanges(saved, { ...same, logo: picked() })).toBe(true);
    expect(hasUnsavedChanges({ ...saved, logoUrl }, { ...same, logo: removed })).toBe(true);
    expect(hasUnsavedChanges(saved, { ...same, name: 'Acme Docs', logo: kept })).toBe(true);
  });
});

describe('what the organization form shows after a failed save', () => {
  it('counts the things to fix and puts each message under its field', () => {
    const body = problem(400, 'validation_failed', {
      errors: [
        { field: 'name', message: 'Must be at most 100 characters.' },
        { field: 'slug', message: 'This slug is already taken.' },
      ],
    });

    expect(organizationProblemToFormState(body)).toEqual({
      fieldErrors: {
        name: 'Must be at most 100 characters.',
        slug: 'This slug is already taken.',
      },
      banner: { title: '2 things to fix before saving' },
    });
  });

  it("words the name's problem itself only when the api sends no message", () => {
    const body = problem(400, 'validation_failed', { errors: [{ field: 'name', message: '' }] });

    expect(organizationProblemToFormState(body).fieldErrors).toEqual({
      name: 'Enter a name of 1 to 100 characters.',
    });
  });

  it('says "1 thing" for a single field', () => {
    const body = problem(400, 'validation_failed', {
      errors: [{ field: 'slug', message: 'This slug is reserved. Choose another.' }],
    });

    expect(organizationProblemToFormState(body)).toEqual({
      fieldErrors: { slug: 'This slug is reserved. Choose another.' },
      banner: { title: '1 thing to fix before saving' },
    });
  });

  it("puts the api's message about the Default level under its choice", () => {
    const refused = problem(400, 'validation_failed', {
      errors: [{ field: 'defaultLevel', message: 'Choose Can view to Can delete.' }],
    });

    expect(organizationProblemToFormState(refused)).toEqual({
      fieldErrors: { defaultLevel: 'Choose Can view to Can delete.' },
      banner: { title: '1 thing to fix before saving' },
    });
  });

  it("puts the api's message about the file under Logo", () => {
    expect(organizationProblemToFormState(fileRefused)).toEqual({
      fieldErrors: { logo: "Couldn't read this file as an image." },
      banner: { title: '1 thing to fix before saving' },
    });
  });

  it('says the role does not allow it on not_allowed', () => {
    expect(organizationProblemToFormState(problem(403, 'not_allowed'))).toEqual({
      fieldErrors: {},
      banner: { title: "Your role doesn't allow this." },
    });
  });

  it.each([
    ['no answer', undefined],
    ['an unknown problem', problem(500, 'internal_error')],
    [
      'a field the form does not have',
      problem(400, 'validation_failed', { errors: [{ field: 'team', message: 'Unknown.' }] }),
    ],
  ])('shows a generic red box for %s', (_, body) => {
    expect(organizationProblemToFormState(body)).toEqual({
      fieldErrors: {},
      banner: {
        title: "The settings weren't saved",
        text: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
      },
    });
  });

  it('warns about a file over 5 MB before sending it', () => {
    const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' });

    expect(logoPickProblem(big)).toBe('The largest logo you can upload is 5 MB.');
    expect(logoPickProblem(picked().file)).toBeUndefined();
  });
});

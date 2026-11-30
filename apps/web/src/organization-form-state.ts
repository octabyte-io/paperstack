import type { Client } from 'openapi-fetch';
import { createApiClient } from '@/lib/api/client';
import type { components, paths } from '@/lib/api/schema.gen';
import { andList } from '@/and-list';
import type { DefaultLevel } from '@/default-level';
import { type Banner, Problem, troubleText, notAllowedText } from '@/form-problem';

/** The organization as its settings page shows it: id, name, slug, logo address and Default level. */
export type OrganizationSettings = components['schemas']['OrganizationSettings'];

/** What `PATCH /api/v1/organization` takes: only the fields that change. */
export type OrganizationChanges =
  paths['/api/v1/organization']['patch']['requestBody']['content']['application/json'];

/**
 * What happens to the logo on save: left as it is, replaced by a picked file (held in the browser,
 * with a `data:` address to preview it), or removed.
 */
export type LogoDraft =
  { kind: 'kept' } | { kind: 'picked'; file: File; previewUrl: string } | { kind: 'removed' };

/** What the person has typed or chosen in the form, and what they did with the logo. */
export interface OrganizationDraft {
  name: string;
  slug: string;
  defaultLevel: DefaultLevel;
  logo: LogoDraft;
}

/** What the organization form shows after a failed save. */
export interface OrganizationFormState {
  fieldErrors: Partial<Record<'name' | 'slug' | 'defaultLevel' | 'logo', string>>;
  banner?: Banner;
}

/** The largest logo file, the same fixed number the api checks (it stays the judge). */
const largestLogoBytes = 5 * 1024 * 1024;

const logoTooLarge = 'The largest logo you can upload is 5 MB.';

/** Why a picked logo file can't be sent (too large), or `undefined` when it can. */
export function logoPickProblem(file: File): string | undefined {
  return file.size > largestLogoBytes ? logoTooLarge : undefined;
}

/**
 * The name, slug and Default level of `draft` that differ from what is `saved`; empty when none
 * did.
 */
export function changesToSave(
  saved: OrganizationSettings,
  draft: OrganizationDraft,
): OrganizationChanges {
  return {
    ...(draft.name === saved.name ? {} : { name: draft.name }),
    ...(draft.slug === saved.slug ? {} : { slug: draft.slug }),
    ...(draft.defaultLevel === saved.defaultLevel ? {} : { defaultLevel: draft.defaultLevel }),
  };
}

/** Whether anything in `draft` (name, slug, Default level or logo) differs from what is `saved`. */
export function hasUnsavedChanges(saved: OrganizationSettings, draft: OrganizationDraft): boolean {
  return draft.logo.kind !== 'kept' || Object.keys(changesToSave(saved, draft)).length > 0;
}

/** The server had a problem, didn't answer, or refused too many requests (`body`, its answer). */
const serverTrouble = (body?: unknown): OrganizationFormState => ({
  fieldErrors: {},
  banner: { title: "The settings weren't saved", text: troubleText(body) },
});

/** "N things to fix", counting the fields to fix. */
const thingsToFix = (count: number) =>
  `${String(count)} ${count === 1 ? 'thing' : 'things'} to fix`;

/**
 * Turns the body of a failed save (`undefined` when the api didn't answer) into what the form
 * shows. Each field's message comes from the api, which words each of its rules for people; the
 * name's own wording here is only for an api that sends none.
 */
export function organizationProblemToFormState(body: unknown): OrganizationFormState {
  const parsed = Problem.safeParse(body);
  if (!parsed.success) return serverTrouble();
  const { code, errors = [] } = parsed.data;
  if (code === 'not_allowed') return { fieldErrors: {}, banner: { title: notAllowedText } };
  if (code === 'logo_too_large')
    return {
      fieldErrors: { logo: logoTooLarge },
      banner: { title: `${thingsToFix(1)} before saving` },
    };
  if (code !== 'validation_failed') return serverTrouble(body);
  const fieldErrors: OrganizationFormState['fieldErrors'] = {};
  for (const { field, message } of errors) {
    if (field === 'name') fieldErrors.name = message || 'Enter a name of 1 to 100 characters.';
    if (field === 'slug') fieldErrors.slug = message;
    if (field === 'defaultLevel') fieldErrors.defaultLevel = message;
    if (field === 'file') fieldErrors.logo = message;
  }
  const count = Object.keys(fieldErrors).length;
  return count > 0
    ? { fieldErrors, banner: { title: `${thingsToFix(count)} before saving` } }
    : serverTrouble();
}

/**
 * How a save ended: the organization as now saved, or what the form shows. A failed logo call
 * after a saved name or slug also carries the organization as now saved.
 */
export type SaveOutcome =
  | { kind: 'saved'; organization: OrganizationSettings }
  | { kind: 'failed'; state: OrganizationFormState; organization?: OrganizationSettings };

/** "The name and slug", "The name, slug and default level", "The slug": the parts `changes` saved. */
function savedParts(changes: OrganizationChanges): string {
  const parts = [
    changes.name !== undefined && 'name',
    changes.slug !== undefined && 'slug',
    changes.defaultLevel !== undefined && 'default level',
  ].filter((part) => part !== false);
  return `The ${andList(parts)}`;
}

/**
 * What the form shows when the logo call failed after `changes` were saved: a box saying truthfully
 * what was saved and what was not, and the logo's own message under Logo.
 */
function logoFailedAfter(
  changes: OrganizationChanges,
  { fieldErrors, banner }: OrganizationFormState,
): OrganizationFormState {
  const count = Object.keys(fieldErrors).length;
  const verb = Object.keys(changes).length > 1 ? 'were' : 'was';
  return {
    fieldErrors,
    banner: {
      title: `${savedParts(changes)} ${verb} saved; the logo was not`,
      text:
        count > 0
          ? `${thingsToFix(count)} before saving the logo again.`
          : (banner?.text ?? banner?.title),
    },
  };
}

type Answer =
  | { kind: 'saved'; organization: OrganizationSettings }
  | { kind: 'failed'; state: OrganizationFormState };

/**
 * Turns one api call's result into an answer; `noContent` gives the organization after a `204`.
 * No answer at all reads as the server's trouble.
 */
async function answerOf(
  call: Promise<{ data?: OrganizationSettings; error?: unknown; response: Response }>,
  noContent?: () => OrganizationSettings,
): Promise<Answer> {
  try {
    const { data, error, response } = await call;
    if (data) return { kind: 'saved', organization: data };
    if (noContent && response.status === 204) return { kind: 'saved', organization: noContent() };
    return { kind: 'failed', state: organizationProblemToFormState(error) };
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return { kind: 'failed', state: organizationProblemToFormState(undefined) };
  }
}

/** Sends the logo part of `draft`: `PUT` with the picked file, or `DELETE`. */
function saveLogo(
  organization: OrganizationSettings,
  logo: Exclude<LogoDraft, { kind: 'kept' }>,
  client: Client<paths>,
): Promise<Answer> {
  if (logo.kind === 'removed')
    return answerOf(client.DELETE('/api/v1/organization/logo'), () => ({
      ...organization,
      logoUrl: null,
    }));
  return answerOf(
    client.PUT('/api/v1/organization/logo', {
      // The typed body only names the part; the file itself goes as multipart form data.
      body: { file: logo.file.name },
      bodySerializer: () => {
        const form = new FormData();
        form.append('file', logo.file);
        return form;
      },
    }),
  );
}

/**
 * Saves what changed in `draft`: first the name, slug and Default level with
 * `PATCH /api/v1/organization`, and only once those are saved, the logo (`PUT` with the picked file
 * as the `file` part, or `DELETE`). They go first so the most common refusals (rule breaks) leave
 * nothing saved. In the browser the client is the shared browser-side one, which soft-refreshes the
 * page when the role no longer allows it.
 */
export async function saveOrganization(
  saved: OrganizationSettings,
  draft: OrganizationDraft,
  client: Client<paths> = createApiClient(),
): Promise<SaveOutcome> {
  const changes = changesToSave(saved, draft);
  const named = Object.keys(changes).length > 0;
  const first: Answer = named
    ? await answerOf(client.PATCH('/api/v1/organization', { body: changes }))
    : { kind: 'saved', organization: saved };
  if (first.kind === 'failed' || draft.logo.kind === 'kept') return first;
  const second = await saveLogo(first.organization, draft.logo, client);
  if (second.kind === 'saved' || !named) return second;
  return {
    kind: 'failed',
    organization: first.organization,
    state: logoFailedAfter(changes, second.state),
  };
}

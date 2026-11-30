import type { z } from 'zod';
import type { paths } from '@/lib/api/schema.gen';
import { type Banner, fieldsNeedFixing, Problem, rateLimitedText } from './form-problem';

/** What `POST /api/v1/setup` takes, from the api's generated types. */
export type FinishSetupBody =
  paths['/api/v1/setup']['post']['requestBody']['content']['application/json'];

/** The setup form's fields, named as the api names them. */
export type SetupField = keyof FinishSetupBody;

// Each field once; the compiler checks this against the api's request body, so none goes missing.
const fieldSet: Record<SetupField, true> = {
  setupCode: true,
  organizationName: true,
  ownerName: true,
  email: true,
  password: true,
};

/** The setup form's fields, in form order. */
export const setupFields = Object.keys(fieldSet) as SetupField[];

/** One message per field that needs fixing. */
type FieldErrors = Partial<Record<SetupField, string>>;

/** What the form shows after a failed attempt: messages to fix, or the already-done screen. */
export type SetupFormState =
  { kind: 'fix'; fieldErrors: FieldErrors; banner?: Banner } | { kind: 'already-done' };

function isSetupField(field: string): field is SetupField {
  return Object.hasOwn(fieldSet, field);
}

const didntFinish = "Setup didn't finish";

/**
 * The server had a problem or didn't answer; or it refused too many requests (`body`, its answer),
 * which says how long to wait.
 */
const serverTrouble = (body?: unknown): SetupFormState => ({
  kind: 'fix',
  fieldErrors: {},
  banner: {
    title: didntFinish,
    text:
      rateLimitedText(body) ??
      "PaperStack's server had a problem or didn't answer. What you entered is still here, so try again in a moment.",
  },
});

/** Each input message under its field (the first per field), counted in the banner. */
function invalidInput({ detail, errors = [] }: z.infer<typeof Problem>): SetupFormState {
  const fieldErrors: FieldErrors = {};
  for (const { field, message } of errors) {
    if (isSetupField(field)) fieldErrors[field] ??= message;
  }
  const count = Object.keys(fieldErrors).length;
  return {
    kind: 'fix',
    fieldErrors,
    banner: count > 0 ? { title: fieldsNeedFixing(count) } : { title: didntFinish, text: detail },
  };
}

/**
 * Turns the body of a failed `POST /api/v1/setup` (`undefined` when the api didn't answer) into what
 * the form shows. Problems are told apart by their stable `code`; anything unexpected gets a generic
 * message, and the api's internals never reach the page.
 */
export function problemToFormState(body: unknown): SetupFormState {
  const parsed = Problem.safeParse(body);
  if (!parsed.success) return serverTrouble();
  const problem = parsed.data;
  switch (problem.code) {
    case 'validation_failed':
      return invalidInput(problem);
    case 'setup_code_invalid':
      return { kind: 'fix', fieldErrors: { setupCode: problem.detail } };
    case 'setup_already_done':
      return { kind: 'already-done' };
    default:
      return serverTrouble(body);
  }
}

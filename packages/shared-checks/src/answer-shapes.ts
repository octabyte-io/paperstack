// The answer shape each public operation promises, read from the public OpenAPI file: a normal
// case checks its answer fits that shape, never the whole answer, since ids and times differ. A
// file answer (a download, a preview, a thumbnail) is checked to be one: a stream with its type.
import { Ajv2020 } from 'ajv/dist/2020.js';
import { expect } from 'vitest';

import publicFile from '../../../apps/api/openapi.public.json' with { type: 'json' };

interface FileOperation {
  operationId: string;
  responses: Record<string, { content?: Record<string, { schema: object }> }>;
}

/** Each public operation's success answer: its JSON schema, or none (such as a 204's), or a file. */
const successes = new Map(
  Object.values(
    publicFile.paths as unknown as Record<string, Record<string, Partial<FileOperation>>>,
  ).flatMap((item) =>
    Object.values(item).flatMap(({ operationId, responses }) => {
      if (operationId === undefined || responses === undefined) return [];
      const [, success] = Object.entries(responses).find(([code]) => /^2\d\d$/u.test(code)) ?? [];
      const content = success?.content ?? {};
      const file = Object.keys(content).length > 0 && !('application/json' in content);
      return [[operationId, { schema: content['application/json']?.schema, file }] as const];
    }),
  ),
);

const ajv = new Ajv2020({ strict: false, validateFormats: false });

/** Checks `answer` (what the api-client gave back) fits what operation `id` promises. */
export function expectAnswerShape(id: string, answer: unknown): void {
  const success = successes.get(id);
  if (!success) throw new Error(`The public file has no operation ${id}.`);
  if (success.file) {
    const file = answer as { readonly body?: unknown; readonly contentType?: unknown };
    expect(file.body).toBeInstanceOf(ReadableStream);
    expect(typeof file.contentType).toBe('string');
    return;
  }
  if (!success.schema) {
    expect(answer).toBeUndefined();
    return;
  }
  const fits = ajv.validate({ ...success.schema, components: publicFile.components }, answer);
  expect(fits ? 'fits' : ajv.errorsText()).toBe('fits');
}

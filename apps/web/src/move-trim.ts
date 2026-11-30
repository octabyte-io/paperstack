import { z } from 'zod';
import { andList } from './and-list';
import type { components } from './lib/api/schema.gen';

/**
 * A limited document a move would take people off, as the api's `409 people_would_lose_access`
 * lists it: who, for a manager of the document, or only that someone would, for anyone else.
 */
export type LosingDocument = components['schemas']['LosingDocument'];

const Person = z.object({ id: z.string(), name: z.string(), deactivated: z.boolean() });

const LosingAccess = z.object({
  code: z.literal('people_would_lose_access'),
  losingAccess: z.array(
    z.union([
      z.object({ id: z.string(), title: z.string(), people: z.array(Person) }),
      z.object({ id: z.string(), title: z.string(), someone: z.literal(true) }),
    ]),
  ),
});

/**
 * The documents a refused move would take people off, when `body` is the api's
 * `409 people_would_lose_access`; nothing for any other answer.
 */
export function losingAccessOf(body: unknown): LosingDocument[] | undefined {
  return LosingAccess.safeParse(body).data?.losingAccess;
}

/** The warning to ask about before moving anyway: the dialog's title, and a line per document. */
export interface TrimWarning {
  question: string;
  lines: string[];
}

/**
 * The warning before a move into `to` (a folder's name, or Documents at the top) that takes people
 * off the limited documents `losing` (see the ADR on a document's access only narrowing its
 * folder's): who loses access, for a document the mover manages ("Priya will lose access to
 * NDA.pdf."), else a plain sentence with no names or count ("Some people with access to NDA.pdf
 * won't be able to see it in Archive.").
 */
export function trimWarning(losing: readonly LosingDocument[], to: string): TrimWarning {
  return {
    question: 'Move anyway?',
    lines: losing.map((document) =>
      'people' in document
        ? `${andList(document.people.map((person) => person.name))} will lose access to ${document.title}.`
        : `Some people with access to ${document.title} won't be able to see it in ${to}.`,
    ),
  };
}

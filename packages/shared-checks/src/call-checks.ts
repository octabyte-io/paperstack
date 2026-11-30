// The plugin call checks (ADR 0086): the tiny call plugin's calls run as a person through the api's
// own checks, on the test environment and on the api's real plugin stack, so the test
// environment's copy of what a call is refused with, and how a failed call is answered, can't
// drift from the real api (ADR 0098). Each refusal has the same status, `code` and problem shape on
// both sides; only `detail` may be worded differently, except a plugin's own message.
import type { PaperStack } from '@octabyte-io/paperstack-api-client';
import { describe, expect, it } from 'vitest';

import { unique } from './check.js';
import { upload } from './files.js';
import { expectProblem, fieldErrors, refusalOf } from './problems.js';

/** One organization with the call plugin installed and on. */
export interface CallOrganization {
  /** The real api-client, signed in as the organization's Owner. */
  readonly person: PaperStack;
  /** Adds someone with `role`, answering the real api-client signed in as them. */
  addPerson(person: {
    readonly name: string;
    readonly role: 'admin' | 'member' | 'viewer';
  }): Promise<PaperStack>;
  /**
   * Runs the call plugin's call `key` as `as` (the Owner or someone added) with `body` (its
   * `documentId` and `input`, sent as JSON); answers the plugin's answer, or rejects with the real
   * api-client's `PaperStackError`.
   */
  call(key: string, body: Readonly<Record<string, unknown>>, as: PaperStack): Promise<unknown>;
  /**
   * Runs call `key` as {@link call} does, and answers the fact lines PaperStack judged from its
   * answer, by line key (`{ value }` or `{ failed: true }`), or undefined when no line names the
   * call.
   */
  callFacts(
    key: string,
    body: Readonly<Record<string, unknown>>,
    as: PaperStack,
  ): Promise<Readonly<Record<string, unknown>> | undefined>;
  /** Turns the call plugin off, as an admin does. */
  turnOff(): Promise<void>;
  /** Turns the call plugin back on, as an admin does. */
  turnOn(): Promise<void>;
  /** Throws the organization away, when the side keeps one per check. */
  close?(): Promise<void>;
}

/** The PaperStack the call checks run against. */
export interface CallSide {
  readonly name: 'test environment' | 'real api';
  /** An organization for one check; a real api may hand every check the same one. */
  organization(): Promise<CallOrganization>;
}

interface CallCheck {
  readonly name: string;
  run(organization: CallOrganization): Promise<void>;
}

/** A new document the Owner uploaded; answers its id and title. */
async function newDocument({ person }: CallOrganization, name = 'Invoice.txt') {
  const { id, title } = await upload(person, name);
  return { id, title };
}

/** Someone new in `organization` with `role`. */
const added = (organization: CallOrganization, role: 'member' | 'viewer') =>
  organization.addPerson({
    name: unique(role === 'member' ? 'Max Member' : 'Vera Viewer'),
    role,
  });

const answered: readonly CallCheck[] = [
  {
    name: 'answer what the plugin answered, the person handed to it as plain facts',
    run: async (organization) => {
      const { person } = organization;
      const { id, title } = await newDocument(organization);
      const me = await person.me.get();

      const answer = await organization.call(
        'greet',
        { documentId: id, input: { say: 'hi' } },
        person,
      );
      const bare = await organization.call('greet', { documentId: id }, person);

      expect(answer).toEqual({
        greeting: `Hello, ${me.user.name}`,
        role: 'owner',
        title,
        input: { say: 'hi' },
      });
      expect(bare).toMatchObject({ input: null });
    },
  },
  {
    name: 'let a Member run a change call on a document they can edit, and answer nothing as null',
    run: async (organization) => {
      const { id } = await newDocument(organization);
      const member = await added(organization, 'member');

      const answer = await organization.call('stamp', { documentId: id }, member);
      const nothing = await organization.call(
        'greet',
        { documentId: id, input: { does: 'answers-nothing' } },
        member,
      );

      expect(answer).toMatchObject({ role: 'member' });
      expect(nothing).toBeNull();
    },
  },
];

const settings: readonly CallCheck[] = [
  {
    name: 'run a settings call on no document for the Owner and Admins, and refuse a Member and a Viewer',
    run: async (organization) => {
      const admin = await organization.addPerson({ name: unique('Ada Admin'), role: 'admin' });
      const member = await added(organization, 'member');
      const viewer = await added(organization, 'viewer');

      const owned = await organization.call('tidy', {}, organization.person);
      const administered = await organization.call('tidy', { input: { say: 'hi' } }, admin);
      const refusal = await refusalOf(organization.call('tidy', {}, member));
      const viewed = await refusalOf(organization.call('tidy', {}, viewer));

      expect(owned).toEqual({ where: 'settings', documentId: null, role: 'owner', input: null });
      expect(administered).toEqual({
        where: 'settings',
        documentId: null,
        role: 'admin',
        input: { say: 'hi' },
      });
      expectProblem(refusal, 403, 'not_allowed');
      expectProblem(viewed, 403, 'not_allowed');
    },
  },
  {
    name: 'refuse a settings call sent a document with 400 validation_failed',
    run: async (organization) => {
      const { id } = await newDocument(organization);

      const refusal = await refusalOf(
        organization.call('tidy', { documentId: id }, organization.person),
      );

      expectProblem(
        refusal,
        400,
        'validation_failed',
        fieldErrors(['documentId', 'Tidy runs from the settings page, on no document.']),
      );
    },
  },
];

const refused: readonly CallCheck[] = [
  {
    name: 'refuse a call while the plugin is off with 409 plugin_off',
    run: async (organization) => {
      const { id } = await newDocument(organization);
      await organization.turnOff();
      try {
        const refusal = await refusalOf(
          organization.call('greet', { documentId: id }, organization.person),
        );

        expectProblem(refusal, 409, 'plugin_off');
      } finally {
        await organization.turnOn();
      }
    },
  },
  {
    name: 'refuse a call the manifest doesn’t list with 404 plugin_call_not_found',
    run: async (organization) => {
      const { id } = await newDocument(organization);

      const refusal = await refusalOf(
        organization.call('wave', { documentId: id }, organization.person),
      );

      expectProblem(refusal, 404, 'plugin_call_not_found');
    },
  },
  {
    name: 'refuse a person whose role lacks the call’s action with 403 not_allowed',
    run: async (organization) => {
      const { id } = await newDocument(organization);
      const viewer = await added(organization, 'viewer');
      const member = await added(organization, 'member');

      const stamped = await refusalOf(organization.call('stamp', { documentId: id }, viewer));
      const inspected = await refusalOf(organization.call('inspect', { documentId: id }, member));
      const greeted = await organization.call('greet', { documentId: id }, viewer);

      expectProblem(stamped, 403, 'not_allowed');
      expectProblem(inspected, 403, 'not_allowed');
      expect(greeted).toMatchObject({ role: 'viewer' });
    },
  },
  {
    name: 'answer a document the person can’t see, or that is gone, as 404 document_not_found',
    run: async (organization) => {
      const { person } = organization;
      const limited = await newDocument(organization, 'Salary.txt');
      const trashed = await newDocument(organization, 'Old.txt');
      await person.access.setDocumentLimited({ path: { id: limited.id }, body: { limited: true } });
      await person.documents.moveToTrash({ path: { id: trashed.id } });
      const member = await added(organization, 'member');
      const refusal = (documentId: string, as: PaperStack) =>
        refusalOf(organization.call('greet', { documentId }, as));

      const unseen = await refusal(limited.id, member);
      const gone = await refusal(trashed.id, person);
      const unknown = await refusal(crypto.randomUUID(), person);
      const malformed = await refusal('not-an-id', person);

      for (const each of [unseen, gone, unknown, malformed]) {
        expectProblem(each, 404, 'document_not_found');
      }
    },
  },
  {
    name: 'answer a document plugins can’t see as missing, even to the Owner who sees it',
    run: async (organization) => {
      const { person } = organization;
      const { id } = await newDocument(organization, 'Salary.txt');
      await person.access.setDocumentLimited({ path: { id }, body: { limited: true } });

      const refusal = await refusalOf(organization.call('greet', { documentId: id }, person));

      expectProblem(refusal, 404, 'document_not_found');
    },
  },
  {
    name: 'refuse an input over 64 KB, or a document id missing or not text, with 400 validation_failed',
    run: async (organization) => {
      const { person } = organization;
      const { id } = await newDocument(organization);

      const big = await refusalOf(
        organization.call('greet', { documentId: id, input: 'x'.repeat(64 * 1024) }, person),
      );
      const noDocument = await refusalOf(organization.call('greet', {}, person));
      const numbered = await refusalOf(organization.call('greet', { documentId: 5 }, person));

      expectProblem(
        big,
        400,
        'validation_failed',
        fieldErrors(['input', 'Must be at most 64 KB as JSON.']),
      );
      expectProblem(
        noDocument,
        400,
        'validation_failed',
        fieldErrors(['documentId', 'Greet runs on a document: send its id.']),
      );
      expectProblem(
        numbered,
        400,
        'validation_failed',
        fieldErrors(['documentId', 'Must be a string.']),
      );
    },
  },
];

const failed: readonly CallCheck[] = [
  {
    name: 'answer a call that threw, has no code, or answered what can’t be handed on as 502 plugin_call_failed',
    run: async (organization) => {
      const { person } = organization;
      const { id } = await newDocument(organization);
      const failure = (key: string, does?: string) =>
        refusalOf(organization.call(key, { documentId: id, input: { does } }, person));

      const failures = [
        await failure('greet', 'throws'),
        await failure('absent'),
        await failure('greet', 'answers-big'),
        await failure('greet', 'answers-date'),
      ];

      for (const each of failures) expectProblem(each, 502, 'plugin_call_failed');
    },
  },
  {
    name: 'answer a call that gave up as 502 plugin_call_failed, with the plugin’s own message',
    run: async (organization) => {
      const { id } = await newDocument(organization);

      const refusal = await refusalOf(
        organization.call(
          'greet',
          { documentId: id, input: { does: 'gives-up' } },
          organization.person,
        ),
      );

      expectProblem(refusal, 502, 'plugin_call_failed');
      expect(refusal.detail).toBe('This document has no text to greet yet');
    },
  },
];

/** The fact lines judged from `answer`, answered by the call plugin's `facts` call. */
async function factsFrom(organization: CallOrganization, answer: unknown) {
  const { id } = await newDocument(organization);
  return organization.callFacts(
    'facts',
    { documentId: id, input: { answer } },
    organization.person,
  );
}

const facts: readonly CallCheck[] = [
  {
    name: 'judge each fact line of a call’s answer on its own: text, null to hide, failed when missing',
    run: async (organization) => {
      expect(await factsFrom(organization, { kind: 'PDF', size: null })).toEqual({
        kind: { value: 'PDF' },
        size: { value: null },
        pages: { failed: true },
      });
    },
  },
  {
    name: 'fail a fact line over 200 characters, on more than one line, or not text, and keep 200 characters',
    run: async (organization) => {
      expect(
        await factsFrom(organization, { kind: 'x'.repeat(201), size: 'two\nlines', pages: 3 }),
      ).toEqual({ kind: { failed: true }, size: { failed: true }, pages: { failed: true } });
      expect(
        await factsFrom(organization, { kind: '📄'.repeat(200), size: '', pages: null }),
      ).toEqual({
        kind: { value: '📄'.repeat(200) },
        size: { value: '' },
        pages: { value: null },
      });
    },
  },
  {
    name: 'fail every fact line of an answer that isn’t an object, and judge none for a call no line names',
    run: async (organization) => {
      const { id } = await newDocument(organization);
      const failed = { failed: true };

      expect(await factsFrom(organization, ['PDF'])).toEqual({
        kind: failed,
        size: failed,
        pages: failed,
      });
      expect(await factsFrom(organization, 'PDF')).toEqual({
        kind: failed,
        size: failed,
        pages: failed,
      });
      expect(
        await organization.callFacts('greet', { documentId: id }, organization.person),
      ).toBeUndefined();
    },
  },
];

/** Registers every call check against `side` with the test runner (Vitest), one test each. */
export function runCallChecks(side: CallSide): void {
  describe(`the plugin call checks, against the ${side.name}`, () => {
    for (const check of [...answered, ...settings, ...refused, ...failed, ...facts]) {
      it(check.name, async () => {
        const organization = await side.organization();
        try {
          await check.run(organization);
        } finally {
          await organization.close?.();
        }
      });
    }
  });
}

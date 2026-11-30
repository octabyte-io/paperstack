// The team and the audit log as the test environment copies them, checked through the real
// api-client: the people listed and found by name, a duplicate found by its bytes, and the audit
// entries a plugin may see.
import { createHash } from 'node:crypto';

import { expect } from 'vitest';

import { type CheckGroup, unique } from './check.js';
import { allOf, upload } from './files.js';
import { addPerson } from './people.js';
import { expectProblem, fieldErrors, refusalOf } from './problems.js';

const team: CheckGroup = {
  name: 'the team',
  checks: [
    {
      name: 'list a new person among the users and memberships, found by part of their name',
      run: async (organization) => {
        const name = unique('Vera Lane');
        const { user } = await addPerson(organization, 'viewer', name);
        const { person } = organization;

        const users = await person.team.listUsers({ query: { q: name.slice(5).toUpperCase() } });
        const all = await allOf(
          person.paginate(person.team.listMemberships, { query: { limit: 100 } }),
        );

        expect(users.items).toMatchObject([{ id: user.id, name, deactivated: false }]);
        expect(all.find((membership) => membership.userId === user.id)).toMatchObject({
          name,
          role: 'viewer',
          deactivatedAt: null,
        });
      },
    },
    {
      name: 'name a document keeping the same bytes, and refuse what isn’t a SHA-256',
      run: async ({ person }) => {
        const text = unique('Invoice');
        const { id } = await upload(person, 'Invoice.txt', text);
        const sha256 = createHash('sha256').update(text).digest('hex');

        const found = await person.documents.findDuplicates({ query: { sha256 } });
        const refused = await refusalOf(
          person.documents.findDuplicates({ query: { sha256: sha256.toUpperCase() } }),
        );

        expect(found.duplicateOf).toMatchObject([{ documentId: id, versionNumber: 1 }]);
        expectProblem(
          refused,
          400,
          'validation_failed',
          fieldErrors(['sha256', 'Must be 64 lowercase hex characters.']),
        );
      },
    },
    {
      name: 'answer a logo that isn’t the organization’s current one with 404 logo_not_found',
      run: async ({ person }) => {
        const refused = await refusalOf(
          person.organization.getLogo({ path: { logoId: crypto.randomUUID() } }),
        );

        expectProblem(refused, 404, 'logo_not_found');
      },
    },
  ],
};

const auditLog: CheckGroup = {
  name: 'the audit log',
  checks: [
    {
      name: 'list a change’s entry with its activity, doer and subject',
      run: async ({ person }) => {
        const { id } = await upload(person, 'Invoice.txt');
        const me = await person.me.get();

        const { items } = await person.auditLog.list({
          query: { subject: id, activity: ['document.uploaded'], doer: 'me' },
        });

        expect(items).toMatchObject([
          {
            activity: 'document.uploaded',
            doer: { kind: 'person', userId: me.user.id, name: me.user.name },
            subject: { kind: 'document', id, name: 'Invoice' },
            causedBy: null,
          },
        ]);
      },
    },
    {
      name: 'answer a plugin an entry about a limited document as a missing one',
      pluginScopes: ['audit:read'],
      run: async ({ person, plugin }) => {
        const { id } = await upload(person, 'Salary.txt');
        await person.access.setDocumentLimited({
          path: { id },
          body: { limited: true, people: [] },
        });
        const [entry] = (await person.auditLog.list({ query: { subject: id } })).items;

        const listed = await plugin.auditLog.list({ query: { subject: id } });
        const refused = await refusalOf(plugin.auditLog.get({ path: { id: entry?.id ?? '' } }));

        expect(listed.items).toEqual([]);
        expectProblem(refused, 404, 'audit_entry_not_found');
      },
    },
  ],
};

export const teamChecks: readonly CheckGroup[] = [team, auditLog];

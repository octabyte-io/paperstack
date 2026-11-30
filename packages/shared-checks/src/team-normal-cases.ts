// The normal cases of search, the team, uploading and the audit log: finding a document by its
// words, listing the people, the upload limits and duplicates, the organization's logo, and the
// entries a change leaves.
import { createHash } from 'node:crypto';

import { unique } from './check.js';
import { drained, upload } from './files.js';
import type { NormalCase } from './normal-cases.js';
import { addPerson } from './people.js';

/** A word no other check's documents hold: letters only, so search reads it as one word. */
export const uniqueWord = (start: string) =>
  `${start}${crypto
    .randomUUID()
    .replace(/[^a-f]/gu, '')
    .slice(0, 10)}`;

export const teamNormalCases: readonly NormalCase[] = [
  {
    operation: 'searchDocuments',
    run: async ({ person }) => {
      const word = uniqueWord('invoice');
      await upload(person, `${word}.txt`);
      return person.search.documents({ query: { q: word } });
    },
  },
  {
    operation: 'listUsers',
    run: async (organization) => {
      const { user } = await addPerson(organization, 'viewer');
      return organization.person.team.listUsers({ query: { q: user.name } });
    },
  },
  {
    operation: 'listMemberships',
    run: ({ person }) => person.team.listMemberships({ query: { limit: 5 } }),
  },
  { operation: 'listInvites', run: ({ person }) => person.team.listInvites() },
  { operation: 'getUploadLimits', run: ({ person }) => person.documents.getUploadLimits() },
  {
    operation: 'findDuplicateDocuments',
    run: async ({ person }) => {
      const text = unique('Invoice');
      await upload(person, 'Invoice.txt', text);
      const sha256 = createHash('sha256').update(text).digest('hex');
      return person.documents.findDuplicates({ query: { sha256 } });
    },
  },
  {
    operation: 'getOrganizationLogo',
    run: async (organization) => {
      await organization.makeLogo();
      const { logoUrl } = (await organization.person.me.get()).organization;
      const logoId = String(logoUrl).split('/').pop() ?? '';
      return drained(await organization.person.organization.getLogo({ path: { logoId } }));
    },
  },
  {
    operation: 'listAuditEntries',
    run: async ({ person }) => {
      const { id } = await upload(person, 'Invoice.txt');
      return person.auditLog.list({ query: { subject: id } });
    },
  },
  {
    operation: 'getAuditEntry',
    run: async ({ person }) => {
      const { id: subject } = await upload(person, 'Invoice.txt');
      const [entry] = (await person.auditLog.list({ query: { subject } })).items;
      return person.auditLog.get({ path: { id: entry?.id ?? '' } });
    },
  },
];

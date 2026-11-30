// The audit log in `pnpm smoke` (scripts/smoke.ts): a sign-in and an upload through the web port,
// from a made-up visitor IP, are each recorded with that IP, the caller's own, not the address of
// the web container that handed them to the api; after the api restarts, both entries are still
// there. Web trusts forwarded headers from the smoke script's private address (Docker's gateway),
// as it would a proxy in front of it, so the visitor IP is the one the script names.
import { realPdf } from '@paperstack/config/test-files';
import { expectEqual, get, signIn, step, uploadFile } from './smoke-http.ts';

/** The made-up visitor IP the recorded sign-in and upload come from. */
const visitorIp = '203.0.113.72';

/** The entries the steps before the restart found, to find again after it. */
export interface Audited {
  signInId: string;
  uploadId: string;
  documentId: string;
}

interface Entry {
  id: string;
  activity: string;
  doer: { email: string | null };
  subject: { id: string; name: string };
  ip: string | null;
}

/** What the steps compare of an entry. */
const factsOf = ({ activity, doer, subject, ip }: Entry) => ({
  activity,
  doerEmail: doer.email,
  subject: subject.name,
  ip,
});

/** The first page of the audit log matching `query`, as `cookie`'s holder sees it. */
async function listed(cookie: string, query: string): Promise<Entry[]> {
  const answer = await get(`/api/v1/audit-entries?${query}`, cookie);
  expectEqual(answer.status, 200, 'GET /api/v1/audit-entries status');
  return (JSON.parse(answer.body) as { items: Entry[] }).items;
}

/** The upload's `document.uploaded` entries (one), as `cookie`'s holder sees them. */
const uploadEntries = (cookie: string, documentId: string) =>
  listed(cookie, `subject=${documentId}&activity=document.uploaded`);

/**
 * Signs `owner` in and uploads a small PDF, both from {@link visitorIp}, checks the audit log
 * records each with that IP, and answers the entries.
 */
export async function auditedFromVisitor(owner: {
  email: string;
  password: string;
  ownerName: string;
}): Promise<Audited> {
  const from = { 'x-forwarded-for': visitorIp };
  const audited: Audited = { signInId: '', uploadId: '', documentId: '' };
  let cookie = '';
  await step(`a sign-in from ${visitorIp} is recorded as user.signed_in from that IP`, async () => {
    cookie = await signIn(owner.email, owner.password, from);
    const [newest] = await listed(cookie, 'activity=user.signed_in&doer=me&limit=1');
    expectEqual(
      newest && factsOf(newest),
      {
        activity: 'user.signed_in',
        doerEmail: owner.email,
        subject: owner.ownerName,
        ip: visitorIp,
      },
      'newest sign-in entry',
    );
    audited.signInId = newest?.id ?? '';
  });
  // Sent once: trying again would upload a second copy.
  await step(
    `an upload from ${visitorIp} is recorded as document.uploaded from that IP`,
    async () => {
      const uploaded = await uploadFile(
        cookie,
        'smoke-audit-receipt.pdf',
        realPdf(6144),
        undefined,
        from,
      );
      expectEqual(uploaded.status, 201, 'POST /api/v1/documents status');
      audited.documentId = uploaded.document.id;
      const entries = await uploadEntries(cookie, audited.documentId);
      expectEqual(
        entries.map(factsOf),
        [
          {
            activity: 'document.uploaded',
            doerEmail: owner.email,
            subject: 'smoke-audit-receipt',
            ip: visitorIp,
          },
        ],
        'upload entries',
      );
      audited.uploadId = entries[0]?.id ?? '';
    },
    0,
  );
  return audited;
}

/** After the api restarts, the sign-in and upload entries are still there, from {@link visitorIp}. */
export async function auditIsKept(cookie: string, audited: Audited): Promise<void> {
  await step(
    `the upload's document.uploaded entry is still listed after the api restarts, from ${visitorIp}`,
    async () => {
      const entries = await uploadEntries(cookie, audited.documentId);
      expectEqual(
        entries.map(({ id, ip }) => ({ id, ip })),
        [{ id: audited.uploadId, ip: visitorIp }],
        'upload entries',
      );
    },
  );
  await step(
    `the user.signed_in entry is still there after the api restarts, from ${visitorIp}`,
    async () => {
      const answer = await get(`/api/v1/audit-entries/${audited.signInId}`, cookie);
      expectEqual(answer.status, 200, 'GET /api/v1/audit-entries/{id} status');
      const { activity, ip } = JSON.parse(answer.body) as Entry;
      expectEqual({ activity, ip }, { activity: 'user.signed_in', ip: visitorIp }, 'sign-in entry');
    },
  );
}

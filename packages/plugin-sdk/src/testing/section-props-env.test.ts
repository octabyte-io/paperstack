import { PaperStackConnectionError, PaperStackError } from '@octabyte-io/paperstack-api-client';
import { copyText, toast } from '@octabyte-io/paperstack-plugin-sdk/ui';
import { describe, expect, it } from 'vitest';

import { definePlugin } from '../index.js';
import { createTestEnvironment, sectionProps, type TestEnvironment } from './index.js';

// `sectionProps()` given the test environment: the section's `api` and `call()` run for real, as
// the person looking and never more than the plugin, with the message bridge's two limits; and
// what the section showed and asked for, as plain lists.

const manifest = {
  name: 'my-plugin',
  version: '1.2.0',
  displayName: 'My plugin',
  paperstack: '^1.0.0',
  scopes: ['documents:read'],
  events: [],
  calls: [
    { key: 'hello', label: 'Say hello', kind: 'read' },
    { key: 'holds', label: 'Hold on', kind: 'read' },
    { key: 'reset', label: 'Reset', kind: 'change', where: 'settings' },
  ],
};

/** The `holds` calls waiting to answer. */
const waiting: (() => void)[] = [];
const letGo = () => {
  for (const resolve of waiting.splice(0)) resolve();
};

const plugin = definePlugin({
  calls: {
    hello: (call) =>
      Promise.resolve({
        message: `Hello ${call.person.name}`,
        input: call.input,
        role: call.person.role,
      }),
    holds: async () => {
      await new Promise<void>((resolve) => waiting.push(resolve));
      return 'let go';
    },
    reset: (call) => Promise.resolve({ where: call.where, documentId: call.documentId }),
  },
});

/** Invoice.txt uploaded by the Owner, as the section's document snapshot. */
async function invoice(ps: TestEnvironment) {
  const file = new File(['Invoice'], 'Invoice.txt', { type: 'text/plain' });
  const { id } = await ps.person.documents.upload({ body: { file } });
  return { id, title: 'Invoice', extension: 'txt', folderId: null, tagIds: [] };
}

const refusalOf = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);

describe('sectionProps with env', () => {
  it('gives the section an api signed in as the person looking', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const document = await invoice(ps);

    const props = sectionProps({
      env: ps,
      role: 'viewer',
      person: { name: 'Vera Vance' },
      document,
    });
    const read = await props.api.documents.get({ path: { id: document.id } });

    expect(read.fileName).toBe('Invoice.txt');
    expect(props.person).toMatchObject({ name: 'Vera Vance', role: 'viewer', language: 'en' });
  });

  it('makes the person’s changes as that person, by their real id', async () => {
    await using ps = await createTestEnvironment({
      plugin,
      manifest: { ...manifest, scopes: ['documents:write'] },
    });
    const props = sectionProps({ env: ps, role: 'member', person: { name: 'Max Mill' } });

    const file = new File(['Receipt'], 'Receipt.txt', { type: 'text/plain' });
    const { id } = await props.api.documents.upload({ body: { file } });
    const uploaded = await ps.person.documents.get({ path: { id } });

    expect(uploaded.createdBy).toMatchObject({ id: props.person.id, name: 'Max Mill' });
  });

  it('names the person, through the plugin, on the audit entry of their change', async () => {
    await using ps = await createTestEnvironment({
      plugin,
      manifest: { ...manifest, scopes: ['documents:write'] },
    });
    const document = await invoice(ps);
    const props = sectionProps({ env: ps, role: 'member', person: { name: 'Max Mill' }, document });

    await props.api.documents.update({ path: { id: document.id }, body: { title: 'Invoice 7' } });
    await ps.person.documents.update({ path: { id: document.id }, body: { title: 'Invoice 8' } });
    const { items } = await ps.person.auditLog.list({
      query: { activity: ['document.edited'] },
    });

    expect(items.map(({ doer, throughPlugin }) => [doer.name, throughPlugin])).toEqual([
      ['Omar Ali', null],
      ['Max Mill', 'my-plugin'],
    ]);
  });

  it('refuses a Viewer where they can’t go, with the real errors', async () => {
    await using ps = await createTestEnvironment({
      plugin,
      manifest: { ...manifest, scopes: ['documents:write'] },
    });
    const document = await invoice(ps);
    await ps.person.access.setDocumentLimited({
      path: { id: document.id },
      body: { limited: true },
    });
    const props = sectionProps({ env: ps, role: 'viewer', document });

    const hidden = await refusalOf(props.api.documents.get({ path: { id: document.id } }));
    const upload = await refusalOf(
      props.api.documents.upload({
        body: { file: new File(['x'], 'x.txt', { type: 'text/plain' }) },
      }),
    );

    expect(hidden).toBeInstanceOf(PaperStackError);
    expect(hidden).toMatchObject({ status: 404, code: 'document_not_found' });
    expect(upload).toMatchObject({ status: 403, code: 'not_allowed' });
  });

  it('refuses where the plugin’s scopes don’t reach, even an Owner', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const props = sectionProps({ env: ps, role: 'owner' });

    const refused = await refusalOf(props.api.tags.create({ body: { name: 'PDF' } }));

    expect(refused).toMatchObject({ status: 403, code: 'insufficient_scope' });
    expect(props.person.id).toBe((await ps.person.me.get()).user.id);
  });

  it('never shows a person what the plugin can’t see, nor what is only for people', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const document = await invoice(ps);
    await ps.person.access.setDocumentLimited({
      path: { id: document.id },
      body: { limited: true },
    });
    const props = sectionProps({ env: ps, role: 'owner', document });

    const hidden = await refusalOf(props.api.documents.get({ path: { id: document.id } }));
    const me = await refusalOf(props.api.me.get());

    expect(hidden).toMatchObject({ status: 404, code: 'document_not_found' });
    expect(me).toMatchObject({ status: 403, code: 'not_for_plugins' });
  });

  it('runs a call with no set answer as the plugin’s real call, and keeps set answers', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const document = await invoice(ps);
    const props = sectionProps({
      env: ps,
      role: 'viewer',
      person: { name: 'Vera Vance' },
      document,
      calls: { holds: { answer: 'set' } },
    });

    const real = await props.call('hello', { page: 1 });
    const set = await props.call('holds', null);
    const missing = await props.call('goodbye', null);

    expect(real).toEqual({
      ok: true,
      answer: { message: 'Hello Vera Vance', input: { page: 1 }, role: 'viewer' },
    });
    expect(set).toEqual({ ok: true, answer: 'set' });
    expect(missing).toMatchObject({ ok: false, code: 'plugin_call_not_found' });
    expect(props.recorded.calls.map(({ name }) => name)).toEqual(['hello', 'holds', 'goodbye']);
  });

  it('runs a settings call for real on no document, as a settings section sends it', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const props = sectionProps({ env: ps, point: 'settings' });

    const reset = await props.call('reset', null);

    expect(reset).toEqual({ ok: true, answer: { where: 'settings', documentId: null } });
  });

  it('fills the plugin’s name and version in from the environment’s manifest', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });

    expect(sectionProps({ env: ps }).plugin).toEqual({ name: 'my-plugin', version: '1.2.0' });
  });
});

describe('the message bridge’s limits in sectionProps', () => {
  it('fails a call or api request over 64 KB as too big, before it is sent', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const document = await invoice(ps);
    const props = sectionProps({ env: ps, document });
    const big = 'x'.repeat(64 * 1024);

    const call = await props.call('hello', big);
    const api = await refusalOf(
      props.api.documents.upload({
        body: { file: new File([big], 'big.txt', { type: 'text/plain' }) },
      }),
    );

    expect(call).toMatchObject({ ok: false, code: 'request_too_large' });
    expect(api).toBeInstanceOf(PaperStackConnectionError);
    expect((api as Error).cause).toMatchObject({ code: 'request_too_large' });
    expect(props.recorded.calls).toEqual([]);
  });

  it('fails a 21st waiting call or api request at once as too busy', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const document = await invoice(ps);
    const props = sectionProps({ env: ps, document });
    const held = Array.from({ length: 20 }, () => props.call('holds', null));

    const call = await props.call('hello', null);
    const api = await refusalOf(props.api.documents.get({ path: { id: document.id } }));
    letGo();

    expect(call).toMatchObject({ ok: false, code: 'too_busy' });
    expect((api as Error).cause).toMatchObject({ code: 'too_busy' });
    expect(await Promise.all(held)).toEqual(
      Array.from({ length: 20 }, () => ({ ok: true, answer: 'let go' })),
    );
    await expect(props.call('hello', null)).resolves.toMatchObject({ ok: true });
  });
});

describe('sectionProps without env', () => {
  it('fails at once at any use of api, saying to pass env', () => {
    const props = sectionProps({ calls: { hello: { answer: 'hi' } } });

    expect(() => props.api.documents).toThrow(/pass `env`/);
  });

  it('fills in a person, `en` and the plugin from the manifest when only a role is given', () => {
    const props = sectionProps({ role: 'viewer', manifest });

    expect(props.person).toEqual({
      id: expect.any(String) as string,
      name: expect.any(String) as string,
      role: 'viewer',
      language: 'en',
    });
    expect(props.plugin).toEqual({ name: 'my-plugin', version: '1.2.0' });
  });
});

describe('what the section showed and asked for', () => {
  it('records each toast() of the section under test, and counts each refresh()', () => {
    const props = sectionProps();

    toast('Tagged PDF');
    toast('Couldn’t tag', { tone: 'error' });
    props.refresh();

    expect(props.recorded.toasts).toEqual(['Tagged PDF', 'Couldn’t tag']);
    expect(props.recorded.refreshes).toBe(1);
  });

  it('records each copyText() of the section under test, with the “Copied” toast it shows', async () => {
    const props = sectionProps();

    await copyText('Starbucks 4.20');
    toast('Tagged PDF');
    await copyText('');

    expect(props.recorded.copies).toEqual(['Starbucks 4.20', '']);
    expect(props.recorded.toasts).toEqual(['Copied', 'Tagged PDF', 'Copied']);
  });

  it('records a toast into the newest section under test only', () => {
    const first = sectionProps();
    const second = sectionProps();

    toast('Tagged PDF');

    expect(first.recorded.toasts).toEqual([]);
    expect(second.recorded.toasts).toEqual(['Tagged PDF']);
  });
});

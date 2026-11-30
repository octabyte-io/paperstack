// @vitest-environment jsdom
// "Accept all" in AI's "AI suggestions" section, run for real on the test environment against the
// fake AI server: it takes the title, the description and every waiting tag, new ones included,
// one by one as the person who clicked (ADR 0123), so one that can't be taken never blocks the
// rest, and ends with one summary note of what wasn't added and why.
import {
  sectionProps,
  type TestEnvironment,
  type TestSectionProps,
} from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { fakeSettings, invoiceAnswer, slow, startAi, suggestionsOf } from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';
import { RefreshingSection } from '../testing/refreshing.js';

let fake: FakeAiServer;

beforeEach(async () => {
  fake = await startFakeAiServer();
  fake.answerWith({ answer: { ...invoiceAnswer, tags: ['invoice', 'acme', 'Q3-2026'] } });
});

afterEach(async () => {
  cleanup();
  await fake[Symbol.asyncDispose]();
});

/**
 * AI on the fake suggesting a title, a description and the tags "invoice", "acme" and "Q3-2026"
 * (the first two made), the invoice uploaded and suggested for; `before` runs on it, then the
 * section is drawn for Ali, a Member, who `cannot` create tags when told so.
 */
async function drawnForAli({
  cannot = [],
  before = () => Promise.resolve(),
}: {
  cannot?: readonly 'tags.create'[];
  before?: (ps: TestEnvironment, id: string) => Promise<void>;
} = {}) {
  const ps = await startAi({ settings: fakeSettings(fake.address) });
  await ps.person.tags.create({ body: { name: 'invoice', color: 'red' } });
  await ps.person.tags.create({ body: { name: 'acme', color: 'green' } });
  const file = new File(['%PDF-1.7'], 'invoice-1042.pdf', { type: 'application/pdf' });
  const { id } = await ps.person.documents.upload({ body: { file } });
  ps.setText(id, 'INVOICE 1042\nAcme Corporation');
  await ps.settle();
  await before(ps, id);
  const document = { id, title: 'invoice-1042', extension: 'pdf', folderId: null, tagIds: [] };
  const props: TestSectionProps = sectionProps({
    env: ps,
    document,
    role: 'member',
    person: { name: 'Ali Khan' },
    cannot,
  });
  render(<RefreshingSection {...props} />);
  await screen.findByRole('list', { name: 'Suggested tags' });
  return { ps, id, [Symbol.asyncDispose]: () => ps.close() };
}

/** Presses Accept all, and answers the summary note it ends with. */
async function acceptAll(): Promise<string> {
  fireEvent.click(screen.getByRole('button', { name: 'Accept all' }));
  const note = await screen.findByRole('status');
  return note.firstElementChild?.textContent ?? '';
}

/** Document `id`'s title, description and tag names now. */
async function documentOf(ps: TestEnvironment, id: string) {
  const { title, description, tags } = await ps.person.documents.get({ path: { id } });
  return { title, description, tags: tags.map(({ name }) => name).sort() };
}

/** The state of each suggestion of document `id`: the title's, the description's, each tag's by name. */
async function statesOf(ps: TestEnvironment, id: string): Promise<Record<string, string>> {
  const answer = (await suggestionsOf(ps, id)) as unknown as {
    suggestions: { kind: string; state: string }[];
    tags: { name: string; state: string }[];
  };
  const states: [string, string][] = [
    ...answer.suggestions.map(({ kind, state }): [string, string] => [kind, state]),
    ...answer.tags.map(({ name, state }): [string, string] => [name, state]),
  ];
  return Object.fromEntries(states);
}

describe('Accept all', slow, () => {
  it('takes the title, the description and every tag, creating a new one as the person', async () => {
    await using ali = await drawnForAli();
    const { ps, id } = ali;

    expect(await acceptAll()).toBe('Accepted the title and the description. Added 3 tags.');

    expect(await documentOf(ps, id)).toEqual({
      title: invoiceAnswer.title,
      description: invoiceAnswer.description,
      tags: ['Q3-2026', 'acme', 'invoice'],
    });
    const created = await ps.person.auditLog.list({ query: { activity: ['tag.created'] } });
    expect(created.items[0]).toMatchObject({ doer: { name: 'Ali Khan' }, throughPlugin: 'ai' });
    expect(await statesOf(ps, id)).toEqual({
      title: 'accepted',
      description: 'accepted',
      invoice: 'accepted',
      acme: 'accepted',
      'Q3-2026': 'accepted',
    });
    expect(screen.getByRole('group', { name: 'Added' }).textContent).toBe(
      'Added:invoiceacmeQ3-2026',
    );
    expect(screen.queryByRole('button', { name: 'Accept all' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(within(screen.getByRole('status')).queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('skips a locked new tag, adds the rest, and says why the locked one is still waiting', async () => {
    await using ali = await drawnForAli({ cannot: ['tags.create'] });
    const { ps, id } = ali;

    expect(await acceptAll()).toBe(
      "Accepted the title and the description. Added 2 of 3 tags. 'Q3-2026' wasn't added: only someone who can create tags can add it.",
    );

    expect((await documentOf(ps, id)).tags).toEqual(['acme', 'invoice']);
    expect((await ps.person.tags.list()).items.map(({ name }) => name).sort()).toEqual([
      'acme',
      'invoice',
    ]);
    expect((await statesOf(ps, id))['Q3-2026']).toBe('suggested');
    expect(screen.queryByRole('button', { name: 'Accept all' })).toBeNull();
  });

  it('adds what it can once the document is full, and keeps the rest waiting', async () => {
    await using ali = await drawnForAli({
      before: async (ps, id) => {
        for (let index = 0; index < 49; index += 1) {
          const tag = await ps.person.tags.create({ body: { name: `tag ${String(index)}` } });
          await ps.person.documents.addTag({ path: { id, tagId: tag.id } });
        }
      },
    });
    const { ps, id } = ali;

    expect(await acceptAll()).toBe(
      "Accepted the title and the description. Added 1 of 3 tags. 'acme' wasn't added: this document already has 50 tags. 'Q3-2026' wasn't added: this document already has 50 tags.",
    );

    expect(await statesOf(ps, id)).toEqual({
      title: 'accepted',
      description: 'accepted',
      invoice: 'accepted',
      acme: 'suggested',
      'Q3-2026': 'suggested',
    });
    expect(screen.getByRole('button', { name: 'Accept all' })).toBeDefined();
  });

  it('counts a tag deleted meanwhile, and one already put on, as done, saying nothing of them', async () => {
    await using ali = await drawnForAli();
    const { ps, id } = ali;
    const tags = (await ps.person.tags.list()).items;
    const tagNamed = (name: string) => tags.find((each) => each.name === name)?.id ?? '';
    await ps.person.tags.delete({ path: { id: tagNamed('acme') } });
    await ps.person.documents.addTag({ path: { id, tagId: tagNamed('invoice') } });

    expect(await acceptAll()).toBe('Accepted the title and the description. Added 1 tag.');

    expect((await documentOf(ps, id)).tags).toEqual(['Q3-2026', 'invoice']);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('list', { name: 'Suggested tags' })).toBeNull();
  });

  it('takes the rest when the title can’t be written, which stays waiting', async () => {
    await using ali = await drawnForAli();
    const { ps, id } = ali;
    const title = screen.getByRole('listitem', { name: 'Title' });
    fireEvent.click(within(title).getByRole('button', { name: 'Edit' }));
    fireEvent.change(within(title).getByRole('textbox', { name: 'Title' }), {
      target: { value: '  ' },
    });

    expect(await acceptAll()).toBe(
      "Accepted the description. Couldn’t change the title: Title can't be empty. Added 3 tags.",
    );

    expect(await documentOf(ps, id)).toMatchObject({
      title: 'invoice-1042',
      description: invoiceAnswer.description,
    });
    expect((await statesOf(ps, id))['title']).toBe('suggested');
  });
});

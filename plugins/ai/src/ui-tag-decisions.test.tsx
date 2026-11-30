// @vitest-environment jsdom
// Accepting and rejecting suggested existing tags in AI's "AI suggestions" section, tested as a
// plugin author tests a section: with the `suggestions` call's answer set, for what each person
// sees in light and dark mode; and run for real on the test environment against the fake AI
// server, where ✓ adds the tag to the document as the person who clicked (ADR 0123), × only
// tells AI, each shows a note with Undo, and the "Not added" line brings a tag back.
import { sectionProps, type SetAnswer } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import manifest from '../manifest.json' with { type: 'json' };
import {
  decide,
  fakeSettings,
  invoiceAnswer,
  slow,
  startAi,
  createdEntriesOf,
  statesOf,
  tagEntriesOf,
  tagListOf,
  tagNamesOf,
  tagsOf,
} from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';
import { RefreshingSection } from '../testing/refreshing.js';
import { trashedAtFirstDecision } from '../testing/section.js';
import ui from './ui.js';

const SuggestionsSection = ui.sections.suggestions;

/** The 12 colours a tag may have. */
const tagColourNames = new Set([
  'red',
  'orange',
  'amber',
  'lime',
  'green',
  'teal',
  'cyan',
  'blue',
  'indigo',
  'purple',
  'pink',
  'gray',
]);

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset['theme'];
});

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** A tag suggestion as the call answers it: existing when `color` is given, waiting unless `changes` decide it. */
const tag = (name: string, color: string | null, changes: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(),
  state: 'suggested',
  versionNumber: 1,
  decidedAt: null,
  decidedBy: null,
  tagId: color === null ? null : crypto.randomUUID(),
  name,
  color,
  new: color === null,
  ...changes,
});

/** A `suggestions` answer of a done run with only `tags`. */
const answerWith = (...tags: ReturnType<typeof tag>[]) => ({
  setUp: true,
  provider: 'OpenAI',
  versionNumber: 1,
  justAdded: false,
  noWordsYet: false,
  newerWords: false,
  now: { title: 'invoice-1042', description: '', tagIds: [] },
  run: { state: 'done', reason: null, versionNumber: 1, startedAt: ago(13), finishedAt: ago(12) },
  suggestions: [],
  tags,
});

/** The section drawn for a person of `role`, the `suggestions` call answering `answer`. */
function drawn(answer: SetAnswer, role: 'member' | 'viewer' = 'member') {
  render(
    <SuggestionsSection {...sectionProps({ manifest, role, calls: { suggestions: answer } })} />,
  );
}

/** The names of the buttons drawn, leaving out "Suggest again" above the card. */
const buttonNames = () =>
  screen
    .queryAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? button.textContent)
    .filter((name) => name !== 'Suggest again');

const themes = ['light', 'dark'];

/** Expects every colour drawn inline to follow the page's theme. */
function expectThemeColoursOnly() {
  for (const element of document.body.querySelectorAll<HTMLElement>('[style]')) {
    for (const name of ['color', 'background', 'background-color', 'border-color']) {
      const colour = element.style.getPropertyValue(name);
      if (colour === '') continue;
      expect(colour).toMatch(
        /^var\(--[\w-]+\)$|^transparent$|^color-mix\(in srgb, var\(--tag-[a-z]+\) \d+%, var\(--[\w-]+\)\)$/u,
      );
    }
  }
}

const decided = { decidedAt: ago(2), decidedBy: { you: true, name: 'Ali Khan' } };

const lockedLine = 'Only someone who can create tags can add this new tag';

describe('Deciding tags in the “AI suggestions” section', () => {
  it.each(themes)(
    'gives an editor ✓ and × on an existing tag and on a new one, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({ answer: answerWith(tag('invoice', 'red'), tag('Q3-2026', null)) });

      await screen.findByRole('list', { name: 'Suggested tags' });
      expect(buttonNames()).toEqual([
        'Accept tag invoice',
        'Reject tag invoice',
        'Accept tag Q3-2026',
        'Reject tag Q3-2026',
        'Accept all',
      ]);
      expect(screen.queryByText(lockedLine)).toBeNull();
      expectThemeColoursOnly();
    },
  );

  it.each(themes)(
    'shows a lock on a new tag, not ✓, to someone who can’t create tags, who may still reject it, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      const calls = {
        suggestions: { answer: answerWith(tag('invoice', 'red'), tag('Q3-2026', null)) },
      };
      render(
        <SuggestionsSection {...sectionProps({ manifest, cannot: ['tags.create'], calls })} />,
      );

      await screen.findByRole('list', { name: 'Suggested tags' });
      expect(buttonNames()).toEqual([
        'Accept tag invoice',
        'Reject tag invoice',
        'Reject tag Q3-2026',
        'Accept all',
      ]);
      expect(screen.getByRole('img', { name: 'Locked' })).toBeDefined();
      expect(screen.getByText(lockedLine)).toBeDefined();
      expectThemeColoursOnly();
    },
  );

  it.each(themes)(
    'shows decided tags on the Added and Not added lines, a rejected one struck through with ↺, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({
        answer: answerWith(
          tag('invoice', 'red', { state: 'accepted', ...decided }),
          tag('acme', 'green', { state: 'rejected', ...decided }),
          tag('Q3-2026', null, { state: 'rejected', ...decided }),
        ),
      });

      const added = await screen.findByRole('group', { name: 'Added' });
      expect(added.textContent).toBe('Added:invoice');
      const notAdded = screen.getByRole('group', { name: 'Not added' });
      expect(notAdded.textContent).toBe('Not added:acmeQ3-2026');
      expect(within(notAdded).getByText('acme').tagName).toBe('DEL');
      expect(screen.queryByRole('list', { name: 'Suggested tags' })).toBeNull();
      expect(buttonNames()).toEqual(['Bring back tag acme', 'Bring back tag Q3-2026']);
      expectThemeColoursOnly();
    },
  );

  it.each(themes)(
    'offers Accept all only while two or more suggestions wait, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({
        answer: answerWith(
          tag('invoice', 'red'),
          tag('acme', 'green', { state: 'accepted', ...decided }),
        ),
      });

      await screen.findByRole('list', { name: 'Suggested tags' });
      expect(buttonNames()).toEqual(['Accept tag invoice', 'Reject tag invoice']);
      expectThemeColoursOnly();
    },
  );

  it.each(themes)('gives a Viewer no ✓, × or ↺, nor Accept all, in %s mode', async (theme) => {
    document.documentElement.dataset['theme'] = theme;
    drawn(
      {
        answer: answerWith(
          tag('invoice', 'red'),
          tag('Q3-2026', null),
          tag('acme', 'green', { state: 'rejected', ...decided }),
        ),
      },
      'viewer',
    );

    expect(await screen.findByRole('group', { name: 'Not added' })).toBeDefined();
    expect(buttonNames()).toEqual([]);
    expectThemeColoursOnly();
  });

  it('changes nothing once the document went to the trash, and asks to restore it', async () => {
    const props = sectionProps({
      manifest,
      calls: { suggestions: { answer: answerWith(tag('acme', 'green')) } },
    });
    render(<SuggestionsSection {...props} call={trashedAtFirstDecision(props)} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Reject tag acme' }));

    expect(
      await screen.findByText('Restore the document to accept or reject suggestions.'),
    ).toBeDefined();
    expect(buttonNames()).toEqual([]);
    expect(screen.queryByText(/Rejected 'acme'/u)).toBeNull();
  });
});

let fake: FakeAiServer;

/**
 * AI on the fake suggesting "invoice" and "Q3-2026", the tag "invoice" made, the invoice uploaded
 * into folder "Invoices" and suggested for, and the section drawn for Ali, a Member.
 */
async function drawnForAli() {
  const ps = await startAi({ settings: fakeSettings(fake.address) });
  const invoice = await ps.person.tags.create({ body: { name: 'invoice', color: 'red' } });
  const folder = await ps.person.folders.create({ body: { name: 'Invoices', parentId: null } });
  const file = new File(['%PDF-1.7'], 'invoice-1042.pdf', { type: 'application/pdf' });
  const { id } = await ps.person.documents.upload({ query: { folder: folder.id }, body: { file } });
  ps.setText(id, 'INVOICE 1042\nAcme Corporation');
  await ps.settle();
  const document = { id, title: 'invoice-1042', extension: 'pdf', folderId: folder.id, tagIds: [] };
  const props = sectionProps({ env: ps, document, role: 'member', person: { name: 'Ali Khan' } });
  const drawnAs = render(<RefreshingSection {...props} />);
  await screen.findByRole('list', { name: 'Suggested tags' });
  return {
    ps,
    id,
    tagId: invoice.id,
    folderId: folder.id,
    props,
    drawnAs,
    [Symbol.asyncDispose]: () => ps.close(),
  };
}

const press = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
};

describe('Deciding tags for real', slow, () => {
  beforeEach(async () => {
    fake = await startFakeAiServer();
    fake.answerWith({ answer: { ...invoiceAnswer, tags: ['invoice', 'Q3-2026'] } });
  });

  afterEach(async () => {
    await fake[Symbol.asyncDispose]();
  });

  it('adds an accepted tag as the person who clicked, through AI, and shows it Added after a reload', async () => {
    await using ali = await drawnForAli();
    const { ps, id, props } = ali;

    press('Accept tag invoice');

    expect(await screen.findByText("Added 'invoice'")).toBeDefined();
    expect(await tagNamesOf(ps, id)).toEqual(['invoice']);
    expect(await tagEntriesOf(ps)).toEqual([
      { activity: 'document.tag_added', by: 'Ali Khan', kind: 'person', throughPlugin: 'ai' },
    ]);
    expect(props.recorded.refreshes).toBe(1);
    expect(screen.getByRole('group', { name: 'Added' }).textContent).toBe('Added:invoice');

    ali.drawnAs.unmount();
    render(<RefreshingSection {...props} />);
    expect((await screen.findByRole('group', { name: 'Added' })).textContent).toBe('Added:invoice');
  });

  it('moves a rejected tag to Not added with nothing in the audit log, and ↺ brings it back', async () => {
    await using ali = await drawnForAli();
    const { ps, id } = ali;

    press('Reject tag Q3-2026');

    expect(await screen.findByText("Rejected 'Q3-2026'")).toBeDefined();
    expect(await statesOf(ps, id)).toEqual({ invoice: 'suggested', 'Q3-2026': 'rejected' });
    expect(await tagEntriesOf(ps)).toEqual([]);

    press('Bring back tag Q3-2026');

    expect(await screen.findByRole('button', { name: 'Reject tag Q3-2026' })).toBeDefined();
    expect(await statesOf(ps, id)).toEqual({ invoice: 'suggested', 'Q3-2026': 'suggested' });
  });

  it('undoes an accept: the tag comes off the document as the person, and the suggestion waits again', async () => {
    await using ali = await drawnForAli();
    const { ps, id } = ali;
    press('Accept tag invoice');
    await screen.findByText("Added 'invoice'");

    press('Undo');

    expect(await screen.findByRole('button', { name: 'Accept tag invoice' })).toBeDefined();
    expect(screen.queryByText("Added 'invoice'")).toBeNull();
    expect(await tagNamesOf(ps, id)).toEqual([]);
    expect((await tagEntriesOf(ps)).map(({ activity, by }) => [activity, by])).toEqual([
      ['document.tag_removed', 'Ali Khan'],
      ['document.tag_added', 'Ali Khan'],
    ]);
    expect((await statesOf(ps, id))['invoice']).toBe('suggested');
  });

  it('undoes a reject: the suggestion waits again', async () => {
    await using ali = await drawnForAli();
    const { ps, id } = ali;
    press('Reject tag invoice');
    await screen.findByText("Rejected 'invoice'");

    press('Undo');

    expect(await screen.findByRole('button', { name: 'Accept tag invoice' })).toBeDefined();
    expect((await statesOf(ps, id))['invoice']).toBe('suggested');
  });

  it('says a tag deleted meanwhile no longer exists, drops it, and never recreates it', async () => {
    await using ali = await drawnForAli();
    const { ps, id, tagId } = ali;
    await ps.person.tags.delete({ path: { id: tagId } });

    press('Accept tag invoice');

    expect((await screen.findByRole('alert')).textContent).toContain('This tag no longer exists.');
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Accept tag invoice' })).toBeNull();
    });
    expect((await ps.person.tags.list()).items).toEqual([]);
    expect(await tagNamesOf(ps, id)).toEqual([]);
  });

  it.each([
    ['an existing tag', 'invoice', null],
    ['a new tag whose match', 'Q3-2026', 'q3 2026'],
  ])(
    'counts %s already on the document as done, quietly: no note, no Undo',
    async (_, name, match) => {
      await using ali = await drawnForAli();
      const { ps, id } = ali;
      const tagId =
        match === null ? ali.tagId : (await ps.person.tags.create({ body: { name: match } })).id;
      await ps.person.documents.addTag({ path: { id, tagId } });

      press(`Accept tag ${name}`);

      await waitFor(() => {
        expect(screen.queryByRole('button', { name: `Accept tag ${name}` })).toBeNull();
      });
      expect(screen.queryByText(`Added '${name}'`)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(await tagNamesOf(ps, id)).toEqual([match ?? name]);
      expect(await tagEntriesOf(ps)).toHaveLength(1);
      expect(await tagListOf(ps)).toEqual(['invoice', ...(match === null ? [] : [match])]);
    },
  );

  it('says a document with 50 tags has no room, and keeps the tag waiting', async () => {
    await using ali = await drawnForAli();
    const { ps, id } = ali;
    for (let index = 0; index < 50; index += 1) {
      const { id: tagId } = await ps.person.tags.create({ body: { name: `tag ${String(index)}` } });
      await ps.person.documents.addTag({ path: { id, tagId } });
    }

    press('Accept tag invoice');

    expect((await screen.findByRole('alert')).textContent).toContain(
      'This document already has 50 tags.',
    );
    expect((await statesOf(ps, id))['invoice']).toBe('suggested');
  });

  it('changes nothing for someone who can no longer edit the document, and says so', async () => {
    await using ali = await drawnForAli();
    const { ps, id, folderId, props } = ali;
    await ps.person.access.setFolderPerson({
      path: { id: folderId, userId: props.person.id },
      body: { level: 'view' },
    });

    press('Accept tag invoice');
    expect((await screen.findByRole('alert')).textContent).toContain(
      'You can no longer edit this document.',
    );
    press('Reject tag Q3-2026');
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'You can no longer edit this document.',
      );
    });

    expect(await statesOf(ps, id)).toEqual({ invoice: 'suggested', 'Q3-2026': 'suggested' });
    expect(await tagNamesOf(ps, id)).toEqual([]);
    expect(screen.queryByText(/Restore the document/u)).toBeNull();
  });

  const restore = 'Restore the document to accept or reject suggestions.';
  const cantEdit = 'You can no longer edit this document.';

  it.each([
    ['moved to the trash', 'before the click', restore, cantEdit],
    ['moved to the trash', 'just before the tag is added', restore, cantEdit],
    ['hidden from plugins', 'before the click', cantEdit, restore],
    ['hidden from plugins', 'just before the tag is added', cantEdit, restore],
  ])(
    'adds nothing to a document %s %s, and says so in its own words',
    async (what, when, says, never) => {
      await using ali = await drawnForAli();
      const { ps, id, props, drawnAs } = ali;
      const trash = what === 'moved to the trash';
      const goes = async () => {
        if (trash) await ps.person.documents.moveToTrash({ path: { id } });
        else await ps.person.access.setDocumentLimited({ path: { id }, body: { limited: true } });
      };
      // The document goes either now, or as the section adds the tag, after it checked.
      const documents = {
        ...props.api.documents,
        addTag: async (...args: Parameters<typeof props.api.documents.addTag>) => {
          if (when !== 'before the click') await goes();
          return props.api.documents.addTag(...args);
        },
      };
      const api = new Proxy(props.api, {
        get: (target, key, receiver) =>
          key === 'documents' ? documents : (Reflect.get(target, key, receiver) as unknown),
      });
      drawnAs.unmount();
      render(<RefreshingSection {...props} api={api} />);
      const accept = await screen.findByRole('button', { name: 'Accept tag invoice' });
      if (when === 'before the click') await goes();

      fireEvent.click(accept);

      expect(await screen.findByText(says)).toBeDefined();
      expect(screen.queryByText(never)).toBeNull();
      expect(buttonNames()).toEqual([]);
      if (trash) await ps.person.trash.restoreDocument({ path: { id } });
      else await ps.person.access.setDocumentLimited({ path: { id }, body: { limited: false } });
      expect(await tagNamesOf(ps, id)).toEqual([]);
      expect((await statesOf(ps, id))['invoice']).toBe('suggested');
    },
  );

  it('leaves a tag decided in another tab as it is, and says so', async () => {
    await using ali = await drawnForAli();
    const { ps, id } = ali;
    const [invoice] = await tagsOf(ps, id);
    await decide(ps, id, { reject: [invoice?.id ?? ''] });

    press('Accept tag invoice');

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Someone already accepted or rejected this suggestion.',
    );
    expect(await tagNamesOf(ps, id)).toEqual([]);
    expect(screen.getByRole('group', { name: 'Not added' }).textContent).toContain('invoice');
  });

  it('creates an accepted new tag as the person, in one of the 12 colours, then adds it, through AI', async () => {
    await using ali = await drawnForAli();
    const { ps, id } = ali;

    press('Accept tag Q3-2026');

    expect(await screen.findByText("Added 'Q3-2026'")).toBeDefined();
    expect(await tagNamesOf(ps, id)).toEqual(['Q3-2026']);
    const made = (await ps.person.tags.list()).items.find(({ name }) => name === 'Q3-2026');
    expect([...tagColourNames]).toContain(made?.color);
    expect(await createdEntriesOf(ps)).toEqual([
      { by: 'Ali Khan', kind: 'person', throughPlugin: 'ai' },
      { by: 'Omar Ali', kind: 'person', throughPlugin: null },
    ]);
    expect(await tagEntriesOf(ps)).toEqual([
      { activity: 'document.tag_added', by: 'Ali Khan', kind: 'person', throughPlugin: 'ai' },
    ]);
    expect(screen.getByRole('group', { name: 'Added' }).textContent).toBe('Added:Q3-2026');
    expect((await tagsOf(ps, id))[1]).toMatchObject({ state: 'accepted', tagId: made?.id });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('adds a matching tag made meanwhile, in another spelling, creating nothing and saying nothing', async () => {
    await using ali = await drawnForAli();
    const { ps, id } = ali;
    await ps.person.tags.create({ body: { name: 'q3 2026' } });

    press('Accept tag Q3-2026');

    expect(await screen.findByText("Added 'Q3-2026'")).toBeDefined();
    expect(await tagNamesOf(ps, id)).toEqual(['q3 2026']);
    expect(await tagListOf(ps)).toEqual(['invoice', 'q3 2026']);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('adds the tag that won a race to create it, saying nothing', async () => {
    await using ali = await drawnForAli();
    const { ps, id, props, drawnAs } = ali;
    const winner = await ps.person.tags.create({ body: { name: 'Q3-2026' } });
    drawnAs.unmount();
    // The match ran just before the other tag was made.
    const call: typeof props.call = (name, input) =>
      name === 'match-tag'
        ? Promise.resolve({ ok: true, answer: { tagId: null } })
        : props.call(name, input);
    render(<RefreshingSection {...props} call={call} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Accept tag Q3-2026' }));

    expect(await screen.findByText("Added 'Q3-2026'")).toBeDefined();
    expect((await ps.person.documents.get({ path: { id } })).tags.map((each) => each.id)).toEqual([
      winner.id,
    ]);
    expect(await tagListOf(ps)).toEqual(['invoice', 'Q3-2026']);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('creates nothing for a rejected new tag', async () => {
    await using ali = await drawnForAli();
    const { ps } = ali;

    press('Reject tag Q3-2026');

    expect(await screen.findByText("Rejected 'Q3-2026'")).toBeDefined();
    expect(await tagListOf(ps)).toEqual(['invoice']);
    expect(await createdEntriesOf(ps)).toHaveLength(1);
  });

  it('undoes an accepted new tag: off the document, kept in the organization, waiting again; accepting again adds it', async () => {
    await using ali = await drawnForAli();
    const { ps, id } = ali;
    press('Accept tag Q3-2026');
    await screen.findByText("Added 'Q3-2026'");

    press('Undo');

    expect(await screen.findByRole('button', { name: 'Accept tag Q3-2026' })).toBeDefined();
    expect(await tagNamesOf(ps, id)).toEqual([]);
    expect(await tagListOf(ps)).toEqual(['invoice', 'Q3-2026']);
    expect((await statesOf(ps, id))['Q3-2026']).toBe('suggested');

    press('Accept tag Q3-2026');

    expect(await screen.findByText("Added 'Q3-2026'")).toBeDefined();
    expect(await tagNamesOf(ps, id)).toEqual(['Q3-2026']);
    expect(await tagListOf(ps)).toEqual(['invoice', 'Q3-2026']);
  });

  it('shows the lock once creating the tag is refused at the click, keeping it waiting', async () => {
    await using ali = await drawnForAli();
    const { ps, id, props, drawnAs } = ali;
    drawnAs.unmount();
    const refused = Object.assign(new Error('not_allowed'), {
      name: 'PaperStackError',
      code: 'not_allowed',
      detail: "Your role doesn't allow this.",
      problem: {},
    });
    const tags = { ...props.api.tags, create: () => Promise.reject(refused) };
    const api = new Proxy(props.api, {
      get: (target, key, receiver) =>
        key === 'tags' ? tags : (Reflect.get(target, key, receiver) as unknown),
    });
    render(<RefreshingSection {...props} api={api} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Accept tag Q3-2026' }));

    expect(await screen.findByText(lockedLine)).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Accept tag Q3-2026' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Accept tag invoice' })).toBeDefined();
    expect((await statesOf(ps, id))['Q3-2026']).toBe('suggested');
    expect(await tagListOf(ps)).toEqual(['invoice']);
  });
});

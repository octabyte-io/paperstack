// @vitest-environment jsdom
// Undo and Undo all in the "Filled in automatically" card of AI's "AI suggestions" section: drawn
// with `sectionProps()` and Testing Library, first with the `suggestions` call's answer set, then
// for real on the SDK's test environment against the fake AI server. Each line AI filled in, while
// the document still holds its value, has an Undo named for it; "Undo all" sits on the heading's
// right while one can still be undone. An undone line shows its value struck through, with who
// undid it and when. Undo puts the value back as the person who clicked, through AI, then records
// it with the `undo` call; Undo all sums up what it undid and skipped in a status line. People who
// may not edit, and a document in the trash, get no buttons.
import type { JsonValue } from '@octabyte-io/paperstack-plugin-sdk';
import { sectionProps, type TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import manifest from '../manifest.json' with { type: 'json' };
import { fakeSettings, invoiceAnswer, slow, startAi, suggestionsOf } from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';
import { RefreshingSection } from '../testing/refreshing.js';
import ui from './ui.js';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset['theme'];
});

const SuggestionsSection = ui.sections.suggestions;

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** What every filled line carries: filled 4 minutes ago, still on the document. */
const line = () => ({
  id: crypto.randomUUID(),
  state: 'filled',
  was: null,
  versionNumber: 1,
  filledAt: minutesAgo(4),
  changedSince: false,
  decidedAt: null,
  decidedBy: null,
});

const titleFill = { ...line(), kind: 'title', value: 'Acme invoice INV-2041', was: 'invoice' };
const descriptionFill = { ...line(), kind: 'description', value: 'Hosting for September.' };
const acmeFill = {
  ...line(),
  kind: 'tag',
  value: 'acme',
  tagId: crypto.randomUUID(),
  color: 'green',
};
const totalFill = {
  ...line(),
  kind: 'field',
  fieldId: crypto.randomUUID(),
  name: 'Total',
  type: 'number',
  value: '4250',
};

/** A `suggestions` answer: OpenAI set up, its run done on upload 4 minutes ago, `filled` filled. */
const answerWith = (filled: JsonValue[]) => ({
  setUp: true,
  provider: 'OpenAI',
  versionNumber: 1,
  justAdded: false,
  noWordsYet: false,
  newerWords: false,
  now: { title: 'Acme invoice INV-2041', description: '', tagIds: [acmeFill.tagId] },
  run: {
    state: 'done',
    reason: null,
    versionNumber: 1,
    startedHow: 'upload',
    askedBy: null,
    startedAt: minutesAgo(5),
    finishedAt: minutesAgo(4),
  },
  suggestions: [],
  tags: [],
  filled,
});

/** The section drawn for someone of `role` with the `suggestions` call answering `answer`. */
function drawn(answer: JsonValue, role: 'member' | 'viewer' = 'member') {
  const props = sectionProps({ manifest, role, calls: { suggestions: { answer } } });
  render(<SuggestionsSection {...props} />);
  return props;
}

/** Every button's accessible name in the "Filled in automatically" card, in page order. */
const buttonNames = () =>
  within(screen.getByRole('region', { name: 'Filled in automatically' }))
    .queryAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? button.textContent);

/** Every colour drawn inline in the page: each must be one of the page's theme colours. */
function expectThemeColoursOnly() {
  const colours = [...document.body.querySelectorAll<HTMLElement>('[style]')].flatMap((element) =>
    ['color', 'background', 'background-color', 'border-color']
      .map((name) => element.style.getPropertyValue(name))
      .filter((value) => value !== ''),
  );
  for (const colour of colours) expect(colour).toMatch(/^var\(--[\w-]+\)$/u);
}

describe('Undo in the “Filled in automatically” card', () => {
  it.each(['light', 'dark'])(
    'offers Undo on each line still holding the AI’s value, and Undo all, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn(
        answerWith([
          titleFill,
          descriptionFill,
          acmeFill,
          totalFill,
          {
            ...line(),
            kind: 'tag',
            value: 'invoice',
            tagId: null,
            color: null,
            changedSince: true,
          },
        ]),
      );

      await screen.findByRole('list', { name: 'Filled in automatically' });
      expect(buttonNames()).toEqual([
        'Undo all automatic fills',
        'Undo Title',
        'Undo Description',
        'Undo tag acme',
        'Undo Total',
      ]);
      expect(screen.getByRole('button', { name: 'Undo all automatic fills' }).textContent).toBe(
        'Undo all',
      );
      const changed = screen.getByRole('listitem', { name: 'tag invoice' });
      expect(within(changed).queryByRole('button')).toBeNull();
      expectThemeColoursOnly();
    },
  );

  it('shows an undone line struck through, with who undid it and when, and no Undo', async () => {
    drawn(
      answerWith([
        {
          ...titleFill,
          state: 'undone',
          decidedAt: minutesAgo(0),
          decidedBy: { you: true, name: 'Ali Khan' },
        },
        {
          ...totalFill,
          state: 'undone',
          decidedAt: minutesAgo(4),
          decidedBy: { you: false, name: 'Sara Khan' },
        },
      ]),
    );

    const title = await screen.findByRole('listitem', { name: 'Title' });
    expect(title.textContent).toContain('Undone by you · just now');
    expect(title.textContent).not.toContain('Was:');
    expect(within(title).getByText('Acme invoice INV-2041').closest('s')).not.toBeNull();
    const total = screen.getByRole('listitem', { name: 'Total' });
    expect(total.textContent).toContain('Undone by Sara Khan · 4 minutes ago');
    expect(buttonNames()).toEqual([]);
  });

  it('shows the lines without buttons to someone who may not edit, saying who can', async () => {
    drawn(answerWith([titleFill, acmeFill]), 'viewer');

    await screen.findByRole('list', { name: 'Filled in automatically' });
    expect(buttonNames()).toEqual([]);
    expect(
      screen.getByText('People who can edit this document accept, reject or undo what the AI did.'),
    ).toBeDefined();
  });

  it('turns read-only, asking to restore it, once the document went to the trash', async () => {
    const props = sectionProps({
      manifest,
      calls: { suggestions: { answer: answerWith([titleFill]) } },
    });
    let asked = 0;
    const call: typeof props.call = async (name, input) => {
      if (name === 'suggestions') asked += 1;
      if (asked > 1) return { ok: false, code: 'document_not_found', message: 'No document.' };
      return props.call(name, input);
    };
    render(<SuggestionsSection {...props} call={call} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Undo Title' }));

    expect(
      await screen.findByText('Restore the document to accept or reject suggestions.'),
    ).toBeDefined();
    expect(buttonNames()).toEqual([]);
    expect(screen.getByRole('listitem', { name: 'Title' }).textContent).toContain(
      'Acme invoice INV-2041',
    );
  });
});

let fake: FakeAiServer;

/** The invoice's answer: a title, a description, the tag "acme" and a Total. */
const answer = {
  ...invoiceAnswer,
  tags: ['acme'],
  fields: [{ field: 'Total', values: ['1200.00'] }],
};

/**
 * AI on the fake with all four features filling, the invoice filled in, and the section drawn for
 * Ali, a Member, in a folder the Owner may take his rights to.
 */
async function drawnForAli() {
  const ps = await startAi({
    settings: {
      ...fakeSettings(fake.address),
      title: 'fill',
      description: 'fill',
      tags: 'fill',
      fields: 'fill',
    },
  });
  const acme = (await ps.person.tags.create({ body: { name: 'acme', color: 'green' } })).id;
  const total = (await ps.person.fields.create({ body: { name: 'Total', type: 'number' } })).id;
  const folder = await ps.person.folders.create({ body: { name: 'Invoices', parentId: null } });
  const file = new File(['%PDF-1.7'], 'invoice-1042.pdf', { type: 'application/pdf' });
  const { id } = await ps.person.documents.upload({ query: { folder: folder.id }, body: { file } });
  ps.setText(id, 'INVOICE 1042\nAcme Corporation\nTotal due: 1,200.00 EUR');
  await ps.settle();
  const document = {
    id,
    title: 'invoice-1042',
    extension: 'pdf',
    folderId: folder.id,
    tagIds: [acme],
  };
  const props = sectionProps({ env: ps, document, role: 'member', person: { name: 'Ali Khan' } });
  render(<RefreshingSection {...props} />);
  await screen.findByRole('button', { name: 'Undo Title' });
  return {
    ps,
    id,
    acme,
    total,
    folderId: folder.id,
    props,
    [Symbol.asyncDispose]: () => ps.close(),
  };
}

/** Presses button `name` once it is enabled: while a decision is on its way, none is. */
const press = async (name: string) => {
  const button = screen.getByRole('button', { name });
  await waitFor(() => {
    expect(button.hasAttribute('disabled')).toBe(false);
  });
  fireEvent.click(button);
};

/** The document changes in the audit log: what, who made them, and the plugin they came through. */
const changesOf = async (ps: TestEnvironment) =>
  (
    await ps.person.auditLog.list({
      query: {
        activity: ['document.edited', 'document.tag_removed', 'document.field_cleared'],
      },
    })
  ).items.map(({ activity, doer, throughPlugin }) => ({
    activity,
    by: doer.name,
    kind: doer.kind,
    throughPlugin,
  }));

/** The state of each filled line of document `id`, by kind. */
const statesOf = async (ps: TestEnvironment, id: string) =>
  Object.fromEntries(
    (
      (await suggestionsOf(ps, id)) as unknown as { filled: { kind: string; state: string }[] }
    ).filled.map(({ kind, state }) => [kind, state]),
  );

describe('Undoing for real', slow, () => {
  beforeEach(async () => {
    fake = await startFakeAiServer();
    fake.answerWith({ answer });
  });

  afterEach(async () => {
    await fake[Symbol.asyncDispose]();
  });

  it('puts each value back as the person who clicked, through AI, and shows it undone', async () => {
    await using ali = await drawnForAli();
    const { ps, id, total } = ali;

    await press('Undo Title');
    await waitFor(() => {
      expect(screen.getByRole('listitem', { name: 'Title' }).textContent).toContain(
        'Undone by you',
      );
    });
    await press('Undo Description');
    await waitFor(() => {
      expect(screen.getByRole('listitem', { name: 'Description' }).textContent).toContain(
        'Undone by you',
      );
    });
    await press('Undo tag acme');
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Undo tag acme' })).toBeNull();
    });
    await press('Undo Total');
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Undo all automatic fills' })).toBeNull();
    });

    const document = await ps.person.documents.get({ path: { id } });
    expect(document.title).toBe('invoice-1042');
    expect(document.description).toBe('');
    expect(document.tags).toEqual([]);
    expect(document.values.find(({ fieldId }) => fieldId === total)).toBeUndefined();
    const ali_ = { by: 'Ali Khan', kind: 'person', throughPlugin: 'ai' };
    expect(await changesOf(ps)).toEqual(
      expect.arrayContaining([
        { activity: 'document.edited', ...ali_ },
        { activity: 'document.tag_removed', ...ali_ },
        { activity: 'document.field_cleared', ...ali_ },
      ]),
    );
    expect((await changesOf(ps)).filter(({ kind }) => kind === 'person')).toHaveLength(4);
    expect(await statesOf(ps, id)).toEqual({
      title: 'undone',
      description: 'undone',
      tag: 'undone',
      field: 'undone',
    });
  });

  it('undoes what it can with Undo all, and says what it skipped and why', async () => {
    await using ali = await drawnForAli();
    const { ps, id } = ali;
    await ps.person.documents.update({ path: { id }, body: { title: 'Typed by Omar' } });

    await press('Undo all automatic fills');

    expect((await screen.findByRole('status')).textContent).toBe(
      'Undid 3. Skipped 1: Title was changed since.',
    );
    expect(await statesOf(ps, id)).toEqual({
      title: 'filled',
      description: 'undone',
      tag: 'undone',
      field: 'undone',
    });
    expect((await ps.person.documents.get({ path: { id } })).title).toBe('Typed by Omar');
    expect(screen.queryByRole('button', { name: /^Undo/u })).toBeNull();
  });

  it('changes nothing for a line changed or undone meanwhile, and says so', async () => {
    await using ali = await drawnForAli();
    const { ps, id } = ali;
    await ps.person.documents.update({ path: { id }, body: { title: 'Typed by Omar' } });

    await press('Undo Title');
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Title was changed since, so it can’t be undone here.',
    );
    expect((await ps.person.documents.get({ path: { id } })).title).toBe('Typed by Omar');

    const [description] = (
      (await suggestionsOf(ps, id)) as unknown as { filled: { id: string; kind: string }[] }
    ).filled.filter(({ kind }) => kind === 'description');
    await ps.person.documents.update({ path: { id }, body: { description: '' } });
    await ps.plugin.call('undo', {
      documentId: id,
      input: { id: description?.id ?? '' },
      as: ps.person,
    });
    await press('Undo Description');
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Someone already undid this.');
    });
  });

  it('changes nothing for someone who can no longer edit the document, and says so', async () => {
    await using ali = await drawnForAli();
    const { ps, id, folderId, props } = ali;
    await ps.person.access.setFolderPerson({
      path: { id: folderId, userId: props.person.id },
      body: { level: 'view' },
    });

    await press('Undo tag acme');

    expect((await screen.findByRole('alert')).textContent).toContain(
      'You can no longer edit this document.',
    );
    expect((await ps.person.documents.get({ path: { id } })).tags.map(({ name }) => name)).toEqual([
      'acme',
    ]);
    expect((await statesOf(ps, id))['tag']).toBe('filled');
  });
});

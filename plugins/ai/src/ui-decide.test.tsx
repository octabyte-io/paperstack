// @vitest-environment jsdom
// Accepting, editing and rejecting AI suggestions in AI's "AI suggestions" section, tested as a
// plugin author tests a section: with the `suggestions` call's answer set, for what each person
// sees in light and dark mode; and run for real on the test environment against the fake AI
// server, where Accept writes to the document as the person who clicked (ADR 0123).
import {
  sectionProps,
  type SetAnswer,
  type TestEnvironment,
} from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import manifest from '../manifest.json' with { type: 'json' };
import {
  decide,
  fakeSettings,
  invoiceAnswer,
  slow,
  startAi,
  suggestedUpload,
  suggestionsByKind,
} from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';
import { trashedAtFirstDecision } from '../testing/section.js';
import ui from './ui.js';

const SuggestionsSection = ui.sections.suggestions;

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset['theme'];
});

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** A suggestion as the call answers it: waiting, unless `changes` decide it. */
const row = (kind: string, value: string, changes: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(),
  kind,
  value,
  state: 'suggested',
  versionNumber: 1,
  edited: false,
  decidedAt: null,
  decidedBy: null,
  ...changes,
});

/** A `suggestions` answer with `suggestions`, made 12 minutes ago by OpenAI. */
const answerOf = (...suggestions: ReturnType<typeof row>[]) => ({
  setUp: true,
  provider: 'OpenAI',
  versionNumber: 1,
  justAdded: false,
  noWordsYet: false,
  newerWords: false,
  now: { title: 'invoice-1042', description: '', tagIds: [] },
  run: {
    state: 'done',
    reason: null,
    versionNumber: 1,
    startedAt: ago(13),
    finishedAt: ago(12),
  },
  suggestions,
  tags: [],
});

const bothWaiting = answerOf(
  row('title', invoiceAnswer.title),
  row('description', invoiceAnswer.description),
);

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
    .map((button) => button.textContent)
    .filter((name) => name !== 'Suggest again');

const themes = ['light', 'dark'];

/** Expects every colour drawn inline to be one of the page's theme colours. */
function expectOnlyThemeColours() {
  for (const element of document.body.querySelectorAll<HTMLElement>('[style]')) {
    for (const name of ['color', 'background', 'background-color', 'border-color']) {
      const colour = element.style.getPropertyValue(name);
      if (colour !== '') expect(colour).toMatch(/^var\(--[\w-]+\)$/u);
    }
  }
}

describe('Deciding in the “AI suggestions” section', () => {
  it.each(themes)(
    'gives an editor Accept, Edit and Reject, and Accept all, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({ answer: bothWaiting });

      const title = await screen.findByRole('listitem', { name: 'Title' });
      expect(
        within(title)
          .getAllByRole('button')
          .map((b) => b.textContent),
      ).toEqual(['Accept', 'Edit', 'Reject']);
      expect(
        within(document.querySelector('footer') as HTMLElement).getByRole('button').textContent,
      ).toBe('Accept all');
      expect(screen.queryByText(/People who can edit/u)).toBeNull();
      expectOnlyThemeColours();
    },
  );

  it.each(themes)('gives a Viewer no buttons, and says who decides, in %s mode', async (theme) => {
    document.documentElement.dataset['theme'] = theme;
    drawn({ answer: bothWaiting }, 'viewer');

    expect(
      await screen.findByText('People who can edit this document accept or reject suggestions.'),
    ).toBeDefined();
    expect(screen.getByText(invoiceAnswer.title)).toBeDefined();
    expect(buttonNames()).toEqual([]);
    expectOnlyThemeColours();
  });

  it.each(themes)('shows decided rows with who decided and when, in %s mode', async (theme) => {
    document.documentElement.dataset['theme'] = theme;
    drawn({
      answer: answerOf(
        row('title', 'Invoice 1042 from Acme Corp', {
          state: 'accepted',
          edited: true,
          decidedAt: ago(3),
          decidedBy: { you: true, name: 'Ali Khan' },
        }),
        row('description', invoiceAnswer.description, {
          state: 'rejected',
          decidedAt: ago(5),
          decidedBy: { you: false, name: 'Ali Khan' },
        }),
      ),
    });

    const title = await screen.findByRole('listitem', { name: 'Title' });
    expect(title.textContent).toContain(
      'Accepted by you · 3 minutes ago · edited before accepting',
    );
    const description = screen.getByRole('listitem', { name: 'Description' });
    expect(description.textContent).toContain('Rejected by Ali Khan · 5 minutes ago');
    expect(screen.getByText(invoiceAnswer.description).closest('del')).not.toBeNull();
    expect(buttonNames()).toEqual([]);
    expectOnlyThemeColours();
  });

  it.each(themes)(
    'shows the rows read-only once the document went to the trash meanwhile, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      const props = sectionProps({ manifest, calls: { suggestions: { answer: bothWaiting } } });
      render(<SuggestionsSection {...props} call={trashedAtFirstDecision(props)} />);
      const title = await screen.findByRole('listitem', { name: 'Title' });

      press(title, 'Reject');

      expect(
        await screen.findByText('Restore the document to accept or reject suggestions.'),
      ).toBeDefined();
      expect(screen.getByText(invoiceAnswer.title)).toBeDefined();
      expect(screen.getByText(invoiceAnswer.description)).toBeDefined();
      expect(buttonNames()).toEqual([]);
      expect(screen.queryByText(/No document with this id/u)).toBeNull();
      expect(screen.queryByText(/People who can edit/u)).toBeNull();
      expectOnlyThemeColours();
    },
  );

  it('accepts nothing once the document went to the trash meanwhile', async () => {
    const gone = { code: 'document_not_found', message: 'No document with this id.' };
    let answered = 0;
    const props = sectionProps({
      manifest,
      calls: { suggestions: { answer: bothWaiting } },
    });
    // The first check answers; the one Accept asks first finds the document gone.
    const call: typeof props.call = async (name, input) => {
      if (name === 'suggestions' && (answered += 1) > 1) return { ok: false, ...gone };
      return props.call(name, input);
    };
    render(<SuggestionsSection {...props} call={call} />);
    const title = await screen.findByRole('listitem', { name: 'Title' });

    press(title, 'Accept');

    expect(
      await screen.findByText('Restore the document to accept or reject suggestions.'),
    ).toBeDefined();
    expect(buttonNames()).toEqual([]);
    expect(props.recorded.calls.map(({ name }) => name)).toEqual(['suggestions']);
  });

  it('shows a suggestion typed by hand as already in the document, with no buttons', async () => {
    drawn({
      answer: answerOf(
        row('title', 'invoice-1042', { state: 'accepted', decidedAt: ago(1), decidedBy: null }),
        row('description', invoiceAnswer.description),
      ),
    });

    const title = await screen.findByRole('listitem', { name: 'Title' });
    expect(title.textContent).toContain('Already in the document');
    expect(within(title).queryAllByRole('button')).toEqual([]);
    expect(buttonNames()).toEqual(['Accept', 'Edit', 'Reject']);
  });
});

let fake: FakeAiServer;

/** AI on the fake, the invoice suggested for, and the section drawn for Ali, a Member. */
async function drawnForAli() {
  const ps = await startAi({ settings: fakeSettings(fake.address) });
  const id = await suggestedUpload(ps);
  const document = { id, title: 'invoice-1042', extension: 'pdf', folderId: null, tagIds: [] };
  const props = sectionProps({ env: ps, document, role: 'member', person: { name: 'Ali Khan' } });
  render(<SuggestionsSection {...props} />);
  await screen.findByRole('listitem', { name: 'Title' });
  return { ps, id, [Symbol.asyncDispose]: () => ps[Symbol.asyncDispose]() };
}

const press = (within_: HTMLElement, name: string) => {
  fireEvent.click(within(within_).getByRole('button', { name }));
};

/** The document's title and description now. */
const documentOf = async (ps: TestEnvironment, id: string) => {
  const { title, description } = await ps.person.documents.get({ path: { id } });
  return { title, description };
};

/** The document edits in the audit log: who made them, and the plugin they came through. */
const editsOf = async (ps: TestEnvironment) =>
  (await ps.person.auditLog.list({ query: { activity: ['document.edited'] } })).items.map(
    ({ doer, throughPlugin }) => ({ by: doer.name, kind: doer.kind, throughPlugin }),
  );

describe('Deciding for real', slow, () => {
  beforeEach(async () => {
    fake = await startFakeAiServer();
    fake.answerWith({ answer: invoiceAnswer });
  });

  afterEach(async () => {
    await fake[Symbol.asyncDispose]();
  });

  it('accepts the title as the person who clicked, through AI', async () => {
    await using ali = await drawnForAli();
    const { ps, id } = ali;

    press(screen.getByRole('listitem', { name: 'Title' }), 'Accept');

    expect(await screen.findByText(/Accepted by you/u)).toBeDefined();
    expect(await documentOf(ps, id)).toEqual({ title: invoiceAnswer.title, description: '' });
    expect(await editsOf(ps)).toEqual([{ by: 'Ali Khan', kind: 'person', throughPlugin: 'ai' }]);
    expect((await suggestionsByKind(ps, id)).title).toMatchObject({
      state: 'accepted',
      decidedBy: { name: 'Ali Khan' },
    });
  });

  it('writes the edited text, and keeps it as written, edited before accepting', async () => {
    await using ali = await drawnForAli();
    const { ps, id } = ali;
    const title = screen.getByRole('listitem', { name: 'Title' });

    press(title, 'Edit');
    fireEvent.change(within(title).getByRole('textbox', { name: 'Title' }), {
      target: { value: '  Invoice 1042 from Acme Corp ' },
    });
    press(title, 'Accept');

    expect(await screen.findByText(/edited before accepting/u)).toBeDefined();
    expect((await documentOf(ps, id)).title).toBe('Invoice 1042 from Acme Corp');
    expect((await suggestionsByKind(ps, id)).title).toMatchObject({
      state: 'accepted',
      value: 'Invoice 1042 from Acme Corp',
      edited: true,
    });
  });

  it('rejects the description, leaving the document alone', async () => {
    await using ali = await drawnForAli();
    const { ps, id } = ali;

    press(screen.getByRole('listitem', { name: 'Description' }), 'Reject');

    expect(await screen.findByText(/Rejected by you/u)).toBeDefined();
    expect(await documentOf(ps, id)).toEqual({ title: 'invoice-1042', description: '' });
    expect(await editsOf(ps)).toEqual([]);
  });

  it('accepts both with Accept all, each with its own document update', async () => {
    await using ali = await drawnForAli();
    const { ps, id } = ali;

    fireEvent.click(screen.getByRole('button', { name: 'Accept all' }));

    await waitFor(() => {
      expect(screen.getAllByText(/Accepted by you/u)).toHaveLength(2);
    });
    expect(await documentOf(ps, id)).toEqual({
      title: invoiceAnswer.title,
      description: invoiceAnswer.description,
    });
    expect(await editsOf(ps)).toHaveLength(2);
  });

  it('leaves the suggestion waiting when the write fails, and says why', async () => {
    await using ali = await drawnForAli();
    const { ps, id } = ali;
    const title = screen.getByRole('listitem', { name: 'Title' });

    press(title, 'Edit');
    fireEvent.change(within(title).getByRole('textbox', { name: 'Title' }), {
      target: { value: '  ' },
    });
    press(title, 'Accept');

    expect((await screen.findByRole('alert')).textContent).toContain(
      "Couldn’t change the title: Title can't be empty.",
    );
    expect((await suggestionsByKind(ps, id)).title.state).toBe('suggested');
    expect((await documentOf(ps, id)).title).toBe('invoice-1042');
  });

  it('changes nothing for a suggestion decided in another tab, and says so', async () => {
    await using ali = await drawnForAli();
    const { ps, id } = ali;
    const { title } = await suggestionsByKind(ps, id);
    await decide(ps, id, { reject: [title.id] });

    press(screen.getByRole('listitem', { name: 'Title' }), 'Accept');

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Someone already accepted or rejected this suggestion.',
    );
    expect(await screen.findByText(/Rejected by Omar Ali/u)).toBeDefined();
    expect((await documentOf(ps, id)).title).toBe('invoice-1042');
  });
});

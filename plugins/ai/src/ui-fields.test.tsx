// @vitest-environment jsdom
// Field value suggestions in AI's "AI suggestions" section, tested as a plugin author tests a
// section: with the `suggestions` call's answer set, for what each person sees in light and dark
// mode; and run for real on the test environment against the fake AI server, where Accept writes
// the value with the field's own call as the person who clicked (ADR 0123), Edit is checked by the
// field's rule first, a value PaperStack refuses removes the suggestion with a note, any other
// failure leaves it waiting, and Reject changes nothing in the document.
import { sectionProps } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import manifest from '../manifest.json' with { type: 'json' };
import { fakeSettings, fieldsOf, invoiceAnswer, slow, startAi } from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';
import { RefreshingSection } from '../testing/refreshing.js';
import {
  ago,
  answerWith,
  drawn,
  expectThemeColoursOnly,
  fieldAnswer,
  fieldStatesOf,
  pressIn,
  rowTexts,
  SuggestionsSection,
  themes,
  valueEntriesOf,
  valueOf,
} from '../testing/field-section.js';
import { trashedAtFirstDecision } from '../testing/section.js';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset['theme'];
});

/** The names of the buttons drawn, leaving out "Suggest again" above the card. */
const buttonNames = () =>
  screen
    .queryAllByRole('button')
    .map((button) => button.textContent)
    .filter((name) => name !== 'Suggest again');

const decided = { decidedAt: ago(3), decidedBy: { you: true, name: 'Ali Khan' } };

describe('Field value suggestions in the “AI suggestions” section', () => {
  it.each(themes)(
    'shows each field’s row in order, a value beside it struck through, with Accept saying Use or Replace, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({
        answer: answerWith(
          fieldAnswer('Invoice Number', '1042'),
          fieldAnswer('Customer', 'Acme Corporation', 'Acme Corp.'),
        ),
      });

      await screen.findByRole('list', { name: 'Suggested field values' });
      expect(rowTexts()).toEqual([
        'Invoice Number1042AcceptEditReject',
        'CustomerAcme Corp. → Acme CorporationAcceptEditReject',
      ]);
      const customer = screen.getByRole('listitem', { name: 'Customer' });
      expect(within(customer).getByText('Acme Corp.').tagName).toBe('DEL');
      const accepts = screen.getAllByRole('button', { name: 'Accept' });
      expect(accepts.map((button) => button.title)).toEqual(['Use', 'Replace']);
      expectThemeColoursOnly();
    },
  );

  it.each(themes)(
    'shows decided rows with a tick or a strike-through and who decided, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({
        answer: answerWith(
          fieldAnswer('Invoice Number', '1043', null, {
            state: 'accepted',
            edited: true,
            ...decided,
          }),
          fieldAnswer('Customer', 'Acme', null, {
            state: 'rejected',
            decidedAt: ago(60 * 30),
            decidedBy: { you: false, name: 'Sara' },
          }),
        ),
      });

      await screen.findByRole('list', { name: 'Suggested field values' });
      const number = screen.getByRole('listitem', { name: 'Invoice Number' });
      expect(within(number).getByRole('img', { name: 'Accepted' })).toBeDefined();
      expect(number.textContent).toMatch(/Accepted by you · 3 min.* · edited before accepting/u);
      const customer = screen.getByRole('listitem', { name: 'Customer' });
      expect(within(customer).getByText('Acme').tagName).toBe('DEL');
      expect(customer.textContent).toMatch(/Rejected by Sara/u);
      expect(buttonNames()).toEqual([]);
      expectThemeColoursOnly();
    },
  );

  it('gives a Viewer no buttons, and says who decides', async () => {
    drawn({ answer: answerWith(fieldAnswer('Invoice Number', '1042')) }, 'viewer');

    await screen.findByRole('list', { name: 'Suggested field values' });
    expect(buttonNames()).toEqual([]);
    expect(
      screen.getByText('People who can edit this document accept or reject suggestions.'),
    ).toBeDefined();
  });

  it('shows HTML in a value or a field name as text, running nothing', async () => {
    drawn({
      answer: answerWith(
        fieldAnswer('<b>Name</b>', '<img src=x onerror="alert(1)">', '<i>now</i>'),
      ),
    });

    await screen.findByRole('list', { name: 'Suggested field values' });
    expect(screen.getByText('<b>Name</b>')).toBeDefined();
    expect(screen.getByText('<img src=x onerror="alert(1)">')).toBeDefined();
    expect(screen.getByText('<i>now</i>')).toBeDefined();
    expect(document.body.querySelector('img[src="x"], b, i')).toBeNull();
  });

  it('changes nothing once the document went to the trash, and asks to restore it', async () => {
    const props = sectionProps({
      manifest,
      calls: { suggestions: { answer: answerWith(fieldAnswer('Invoice Number', '1042')) } },
    });
    render(<SuggestionsSection {...props} call={trashedAtFirstDecision(props)} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }));

    expect(
      await screen.findByText('Restore the document to accept or reject suggestions.'),
    ).toBeDefined();
    expect(buttonNames()).toEqual([]);
    expect(rowTexts()).toEqual(['Invoice Number1042']);
  });
});

let fake: FakeAiServer;

/**
 * AI on the fake suggesting "1042" for Invoice Number and "Acme Corporation" for Customer, both
 * text fields, the invoice uploaded into folder "Invoices" and suggested for, and the section
 * drawn for Ali, a Member.
 */
async function drawnForAli() {
  const ps = await startAi({ settings: fakeSettings(fake.address) });
  const number = await ps.person.fields.create({ body: { name: 'Invoice Number', type: 'text' } });
  const customer = await ps.person.fields.create({ body: { name: 'Customer', type: 'text' } });
  const folder = await ps.person.folders.create({ body: { name: 'Invoices', parentId: null } });
  const file = new File(['%PDF-1.7'], 'invoice-1042.pdf', { type: 'application/pdf' });
  const { id } = await ps.person.documents.upload({ query: { folder: folder.id }, body: { file } });
  ps.setText(id, 'INVOICE 1042\nAcme Corporation');
  await ps.settle();
  const document = { id, title: 'invoice-1042', extension: 'pdf', folderId: folder.id, tagIds: [] };
  const props = sectionProps({ env: ps, document, role: 'member', person: { name: 'Ali Khan' } });
  render(<RefreshingSection {...props} />);
  await screen.findByRole('list', { name: 'Suggested field values' });
  return {
    ps,
    id,
    numberId: number.id,
    customerId: customer.id,
    folderId: folder.id,
    props,
    [Symbol.asyncDispose]: () => ps.close(),
  };
}

describe('Deciding field values for real', slow, () => {
  beforeEach(async () => {
    fake = await startFakeAiServer();
    fake.answerWith({
      answer: {
        ...invoiceAnswer,
        fields: [
          { field: 'Invoice Number', values: ['1042'] },
          { field: 'Customer', values: ['Acme Corporation'] },
        ],
      },
    });
  });

  afterEach(async () => {
    await fake[Symbol.asyncDispose]();
  });

  it('writes an accepted value as the person who clicked, through AI, and refreshes the page', async () => {
    await using ali = await drawnForAli();
    const { ps, id, numberId, props } = ali;

    pressIn('Invoice Number', 'Accept');

    await waitFor(async () => {
      expect(await fieldStatesOf(ps, id)).toEqual({
        'Invoice Number': 'accepted',
        Customer: 'suggested',
      });
    });
    expect(await valueOf(ps, id, numberId)).toBe('1042');
    expect(await valueEntriesOf(ps)).toEqual([
      { by: 'Ali Khan', kind: 'person', throughPlugin: 'ai' },
    ]);
    expect(props.recorded.refreshes).toBe(1);
    const row = await screen.findByRole('listitem', { name: 'Invoice Number' });
    await waitFor(() => {
      expect(row.textContent).toMatch(/Accepted by you/u);
    });
  });

  it('keeps an open Edit box and its text, and the section, as an accept refreshes the page', async () => {
    await using ali = await drawnForAli();
    const { ps, id } = ali;
    pressIn('Customer', 'Edit');
    fireEvent.change(screen.getByRole('textbox', { name: 'Customer' }), {
      target: { value: 'Acme Corporation GmbH' },
    });

    pressIn('Invoice Number', 'Accept');

    await waitFor(async () => {
      expect((await fieldStatesOf(ps, id))['Invoice Number']).toBe('accepted');
    });
    await waitFor(() => {
      expect(screen.getByRole('listitem', { name: 'Invoice Number' }).textContent).toMatch(
        /Accepted by you/u,
      );
    });
    expect(screen.getByRole('textbox', { name: 'Customer' })).toHaveProperty(
      'value',
      'Acme Corporation GmbH',
    );
  });

  it('rejects a value, changing nothing in the document and writing nothing to its audit log', async () => {
    await using ali = await drawnForAli();
    const { ps, id, customerId } = ali;

    pressIn('Customer', 'Reject');

    await waitFor(async () => {
      expect((await fieldStatesOf(ps, id))['Customer']).toBe('rejected');
    });
    expect(await valueOf(ps, id, customerId)).toBeUndefined();
    expect(await valueEntriesOf(ps)).toEqual([]);
  });

  it('checks an edited value by the field’s rule, saying why under the box, and marks one accepted as edited', async () => {
    await using ali = await drawnForAli();
    const { ps, id, customerId } = ali;

    pressIn('Customer', 'Edit');
    const box = screen.getByRole('textbox', { name: 'Customer' });
    fireEvent.change(box, { target: { value: 'x'.repeat(256) } });
    pressIn('Customer', 'Accept');

    await waitFor(() => {
      expect(box.getAttribute('aria-invalid')).toBe('true');
    });
    const message = document.getElementById(box.getAttribute('aria-describedby') ?? '');
    expect(message?.textContent).toMatch(/255/u);
    expect(await valueOf(ps, id, customerId)).toBeUndefined();
    expect((await fieldStatesOf(ps, id))['Customer']).toBe('suggested');

    fireEvent.change(box, { target: { value: '  Acme Corporation GmbH ' } });
    pressIn('Customer', 'Accept');

    await waitFor(async () => {
      expect((await fieldsOf(ps, id)).find(({ name }) => name === 'Customer')).toMatchObject({
        state: 'accepted',
        value: 'Acme Corporation GmbH',
        edited: true,
      });
    });
    expect(await valueOf(ps, id, customerId)).toBe('Acme Corporation GmbH');
    await waitFor(() => {
      expect(screen.getByRole('listitem', { name: 'Customer' }).textContent).toMatch(
        /edited before accepting/u,
      );
    });
  });

  it('removes a suggestion whose field was deleted meanwhile, with a note, writing nothing', async () => {
    await using ali = await drawnForAli();
    const { ps, id, numberId } = ali;
    await ps.person.fields.delete({ path: { id: numberId } });

    pressIn('Invoice Number', 'Accept');

    expect(
      await screen.findByText('This value couldn’t be saved, so the suggestion was removed.'),
    ).toBeDefined();
    await waitFor(() => {
      expect(screen.queryByRole('listitem', { name: 'Invoice Number' })).toBeNull();
    });
    expect(await valueEntriesOf(ps)).toEqual([]);
    expect(await fieldStatesOf(ps, id)).toEqual({ Customer: 'suggested' });
  });

  it('leaves the suggestion waiting for someone who can no longer edit the document, and says so', async () => {
    await using ali = await drawnForAli();
    const { ps, id, numberId, folderId, props } = ali;
    await ps.person.access.setFolderPerson({
      path: { id: folderId, userId: props.person.id },
      body: { level: 'view' },
    });

    pressIn('Invoice Number', 'Accept');

    expect((await screen.findByRole('alert')).textContent).toContain(
      'You can no longer edit this document.',
    );
    expect(await valueOf(ps, id, numberId)).toBeUndefined();
    expect((await fieldStatesOf(ps, id))['Invoice Number']).toBe('suggested');
  });
});

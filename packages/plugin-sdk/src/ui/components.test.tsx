// @vitest-environment jsdom
// The Frost list as an author's tests get it: the built `/ui` entry, drawn without PaperStack's web app.
import {
  Alert,
  Avatar,
  Button,
  ConfirmDialog,
  Fact,
  Facts,
  IconButton,
  InlineConfirm,
  LabelledSection,
  ListRow,
  Pill,
  ProgressBar,
  Status,
  StatusList,
  TextButton,
  copyText,
  toast,
} from '@octabyte-io/paperstack-plugin-sdk/ui';
import { sectionProps } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

afterEach(cleanup);

const Dot = () => <svg />;

describe('the Frost list from /ui', () => {
  it('draws the buttons, and a click reaches them', () => {
    const clicked: string[] = [];
    render(
      <>
        <Button variant="primary" onClick={() => clicked.push('button')}>
          Re-tag
        </Button>
        <IconButton aria-label="Copy" onClick={() => clicked.push('icon')} />
        <TextButton onClick={() => clicked.push('text')}>Use default</TextButton>
      </>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Re-tag' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use default' }));

    expect(clicked).toEqual(['button', 'icon', 'text']);
  });

  it('draws the content parts', () => {
    render(
      <>
        <Pill tone="accent">PDF</Pill>
        <Facts>
          <Fact name="Tag">PDF</Fact>
        </Facts>
        <ListRow onOpen={() => {}}>Invoice.pdf</ListRow>
        <LabelledSection title="Auto-tag" help="Why each tag was added">
          File type is PDF
        </LabelledSection>
        <Alert tone="info" title="Not tagged yet" />
        <StatusList>
          <Status icon={Dot} name="Worker" status="up" />
        </StatusList>
        <ProgressBar value={0.5} label="Tagging" />
        <Avatar name="Omar Ali" />
      </>,
    );

    expect(screen.getByText('PDF', { selector: 'span' })).toBeTruthy();
    expect(screen.getByText('Tag')).toBeTruthy();
    expect(screen.getByRole('row').textContent).toBe('Invoice.pdf');
    expect(screen.getByRole('region', { name: 'Auto-tag' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Not tagged yet');
    expect(screen.getByText('Up')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('50');
    expect(screen.getByText('OA')).toBeTruthy();
  });

  it('asks in place before acting', () => {
    const confirmed: string[] = [];
    render(
      <InlineConfirm
        label="Re-tag"
        question="Re-tag this document?"
        confirmLabel="Yes, re-tag"
        backLabel="Keep tags"
        onConfirm={() => confirmed.push('inline')}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Re-tag' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, re-tag' }));

    expect(confirmed).toEqual(['inline']);
  });

  it('asks in a pop-up before acting', async () => {
    const confirmed: string[] = [];
    render(
      <ConfirmDialog
        open
        question="Remove the tag?"
        confirmLabel="Remove"
        onConfirm={() => confirmed.push('dialog')}
        onCancel={() => {}}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));

    expect(confirmed).toEqual(['dialog']);
  });

  it('draws nothing for toast() outside PaperStack’s page, but records it in a test', () => {
    const props = sectionProps();

    toast('Tagged PDF');

    expect(screen.queryByRole('status')).toBeNull();
    expect(props.recorded.toasts).toEqual(['Tagged PDF']);
  });

  it('copies nothing for copyText() outside PaperStack’s page, but records it and its toast in a test', async () => {
    const props = sectionProps();

    await copyText('Starbucks 4.20');

    expect(screen.queryByRole('status')).toBeNull();
    expect(props.recorded.copies).toEqual(['Starbucks 4.20']);
    expect(props.recorded.toasts).toEqual(['Copied']);
  });
});

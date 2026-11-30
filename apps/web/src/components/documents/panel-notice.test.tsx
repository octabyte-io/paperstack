// @vitest-environment jsdom
import { FloatingPanel } from '@paperstack/ui/components/floating-panel';
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type PanelNotice, PanelNoticeToast } from './panel-notice';

afterEach(() => {
  cleanup();
});

/** The stacking layer a Tailwind `z-<n>` class puts an element on. */
function layer(element: HTMLElement): number {
  const match = /(?:^|\s)z-(\d+)(?:\s|$)/.exec(element.className);
  if (!match?.[1]) throw new Error(`no z-index class on ${element.outerHTML.slice(0, 80)}`);
  return Number(match[1]);
}

function showInPanel(note: PanelNotice) {
  render(
    <FloatingPanel
      open
      onClose={() => undefined}
      label="Details"
      title="Details"
      closeLabel="Close"
    >
      <PanelNoticeToast note={note} onClose={() => undefined} />
    </FloatingPanel>,
  );
}

describe('the panel notice toast', () => {
  it('sits above the open floating details panel, so its Undo stays visible and clickable', async () => {
    const onUndo = vi.fn<() => void>();
    showInPanel({ kind: 'undo', text: 'Tag removed', onUndo });

    const panel = screen.getByRole('dialog', { name: 'Details' });
    const toast = screen.getByRole('status');
    expect(layer(toast)).toBeGreaterThan(layer(panel));
    expect(panel.contains(toast)).toBe(false);

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onUndo).toHaveBeenCalledOnce();
  });

  it('shows an error with one action button that calls back when clicked', async () => {
    const onClick = vi.fn<() => void>();
    showInPanel({
      kind: 'error',
      message: 'Couldn’t restore version 2',
      action: { label: 'Try again', onClick },
    });

    const toast = screen.getByRole('alert');
    expect(toast.textContent).toContain('Couldn’t restore version 2');
    expect(layer(toast)).toBeGreaterThan(layer(screen.getByRole('dialog', { name: 'Details' })));

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('shows an error without an action as before: the message and only its close button', async () => {
    const onClose = vi.fn<() => void>();
    render(
      <PanelNoticeToast note={{ kind: 'error', message: 'Couldn’t save' }} onClose={onClose} />,
    );

    expect(screen.getByRole('alert').textContent).toContain('Couldn’t save');
    expect(
      screen.getAllByRole('button').map((button) => button.ariaLabel ?? button.textContent),
    ).toEqual(['Close']);
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('shows nothing without a note', () => {
    render(<PanelNoticeToast note={undefined} onClose={() => undefined} />);

    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

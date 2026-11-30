// The promised Frost list: the shared components (and `toast()`, `copyText()`) a plugin section may
// draw with, so it looks like PaperStack in light, dark and system mode. Adding to the list is safe; removing or
// changing a component breaks plugins, under the manifest's one `paperstack` range.
//
// Only the types are written here. The build replaces this file's code with real copies built from
// PaperStack's own UI package (see `ui-kit/`), and in the page the build setting maps this entry to
// the web app's copy.
import type { ComponentPropsWithoutRef, ComponentType, JSX, ReactNode } from 'react';

/** An icon such as one from `lucide-react`. */
export type FrostIcon = ComponentType<{ className?: string; strokeWidth?: number }>;

/** Button props: a native `<button>`'s, plus its look. */
export interface ButtonProps extends ComponentPropsWithoutRef<'button'> {
  /** `secondary` when not given. */
  variant?: 'primary' | 'danger' | 'secondary' | 'ghost';
  /** `md` when not given; `icon` is a square for an icon alone. */
  size?: 'lg' | 'md' | 'sm' | 'icon';
}

/** A Frost button. */
export declare const Button: (props: ButtonProps) => JSX.Element;

/** A square button showing only an icon; name it with `aria-label` (and `title` for a tooltip). */
export declare const IconButton: (
  props: Omit<ComponentPropsWithoutRef<'button'>, 'type'> & { size?: 'sm' | 'md' },
) => JSX.Element;

/** A small accent text button, such as "Use default". */
export declare const TextButton: (
  props: Omit<ComponentPropsWithoutRef<'button'>, 'type'>,
) => JSX.Element;

/** A small rounded tag naming a state or kind, such as "PDF"; `title` shows on hover. */
export declare const Pill: (props: {
  tone?: 'accent' | 'success' | 'warning' | 'danger' | 'neutral';
  title?: string;
  children: ReactNode;
}) => JSX.Element;

/** A card of name–value lines, each a {@link Fact}. */
export declare const Facts: (props: { className?: string; children: ReactNode }) => JSX.Element;

/** One line of {@link Facts}: the name on the left, the value on the right. */
export declare const Fact: (props: { name: string; children: ReactNode }) => JSX.Element;

/** One row of a list whose rows open something: a click, or Enter on it, calls `onOpen`. */
export declare const ListRow: (
  props: { onOpen: () => void; open?: boolean } & Omit<
    ComponentPropsWithoutRef<'div'>,
    'onClick' | 'onKeyDown' | 'role' | 'tabIndex'
  >,
) => JSX.Element;

/** A section with its heading and a short help line beside its content. */
export declare const LabelledSection: (props: {
  title: string;
  help: string;
  children: ReactNode;
}) => JSX.Element;

/** A message box: a title and an optional line under it. `danger` when no tone is given. */
export declare const Alert: (props: {
  tone?: 'danger' | 'warning' | 'success' | 'info';
  title: string;
  children?: ReactNode;
}) => JSX.Element;

/** A row of a {@link StatusList}: an icon, a name, an optional detail and an Up, Down or Unknown pill. */
export declare const Status: (
  props: {
    icon: FrostIcon;
    name: string;
    status: 'up' | 'down' | 'unknown';
    detail?: string;
  } & ComponentPropsWithoutRef<'li'>,
) => JSX.Element;

/** A bordered list of {@link Status} rows. */
export declare const StatusList: (props: ComponentPropsWithoutRef<'ul'>) => JSX.Element;

/** A thin bar that fills from `value` 0 to 1; `label` names it for screen readers. */
export declare const ProgressBar: (props: { value: number; label: string }) => JSX.Element;

/** A button that asks "are you sure" in place before `onConfirm`, with a spinner while `busy`. */
export declare const InlineConfirm: (props: {
  label: string;
  icon?: ReactNode;
  question: string;
  children?: ReactNode;
  confirmLabel: string;
  backLabel: string;
  busy?: boolean;
  danger?: boolean;
  compact?: boolean;
  onConfirm: () => void;
}) => JSX.Element;

/** A small pop-up that asks before `onConfirm`; Cancel, Esc or `onCancel` backs out. */
export declare const ConfirmDialog: (props: {
  open: boolean;
  question: string;
  children?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  busy?: boolean;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) => JSX.Element;

/** A person's round avatar with their initials; `dimmed` greys it. */
export declare const Avatar: (props: {
  name: string;
  size?: 'sm' | 'md' | 'lg';
  dimmed?: boolean;
}) => JSX.Element;

/** How a toast reads: done (`success`, when not given) or went wrong (`error`). */
export interface ToastOptions {
  tone?: 'success' | 'error';
}

/**
 * Shows a short note at the bottom of the screen ("Tagged PDF"), as PaperStack's own toasts. In a
 * test it is recorded into the newest `sectionProps()`'s `recorded.toasts`; anywhere else outside
 * PaperStack's page it does nothing.
 */
export declare const toast: (message: string, options?: ToastOptions) => void;

/**
 * Puts `text` on the clipboard and shows the "Copied" toast ("Couldn't copy" when the browser
 * refuses), as PaperStack's own copy buttons do. The section never gets the clipboard itself: in a
 * sandboxed frame PaperStack's page writes the text, so there it copies at most 64 KB. In a test
 * it is recorded into the newest `sectionProps()`'s `recorded.copies` (and its "Copied" toast into
 * `recorded.toasts`); anywhere else outside PaperStack's page it does nothing.
 */
export declare const copyText: (text: string) => Promise<void>;

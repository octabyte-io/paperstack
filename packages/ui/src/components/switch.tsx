import { cn } from 'cn';
import type { ComponentProps } from 'react';

/** The switch's track and knob, drawn on or off. */
function SwitchTrack({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors motion-reduce:transition-none',
        checked ? 'bg-accent' : 'bg-ink-3/30',
      )}
    >
      <span
        className={cn(
          'absolute top-0.5 size-4 rounded-full bg-knob shadow transition-[left] motion-reduce:transition-none',
          checked ? 'left-4.5' : 'left-0.5',
        )}
      />
    </span>
  );
}

/**
 * An on/off switch with its label before it, drawn as the menus' switch item; flipping it calls
 * `onChange` with the new state.
 */
export function Switch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => {
        onChange(!checked);
      }}
      className="inline-flex items-center gap-2 rounded-ctl text-sm text-ink-2 outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
    >
      {label}
      <SwitchTrack checked={checked} />
    </button>
  );
}

/**
 * The switch alone, for a form whose own `<label htmlFor>` names it: the same look as
 * {@link Switch}, taking a button's `id`, `disabled` and `aria-*` props.
 */
export function BareSwitch({
  checked,
  onChange,
  className,
  ...props
}: Omit<ComponentProps<'button'>, 'type' | 'role' | 'aria-checked' | 'onClick' | 'onChange'> & {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      {...props}
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => {
        onChange(!checked);
      }}
      className={cn(
        'inline-flex rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:opacity-60',
        className,
      )}
    >
      <SwitchTrack checked={checked} />
    </button>
  );
}

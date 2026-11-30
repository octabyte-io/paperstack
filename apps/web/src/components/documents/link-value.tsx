import { Pencil } from 'lucide-react';

/**
 * A saved link on its Fields card line: blue one-line text opening the address in a new tab,
 * without handing the other site PaperStack or the address it came from. A long address is cut
 * with "…" and shows in full on hover. Someone who may edit gets a pencil beside it to open the box
 * (`onEdit`), so clicking the link always follows it.
 */
export function LinkValue({
  name,
  address,
  onEdit,
}: {
  /** The field's name, for the pencil's accessible name ("Edit portal link"). */
  name: string;
  address: string;
  onEdit: (() => void) | undefined;
}) {
  return (
    <span className="flex min-w-0 items-center justify-end gap-1">
      <a
        href={address}
        target="_blank"
        rel="noopener noreferrer"
        title={address}
        className="min-w-0 truncate rounded-ctl text-accent underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent/50"
      >
        {address}
      </a>
      {onEdit && (
        <button
          type="button"
          aria-label={`Edit ${name.toLowerCase()}`}
          onClick={onEdit}
          className="grid size-6 shrink-0 place-items-center rounded-ctl text-ink-3 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/50"
        >
          <Pencil aria-hidden className="size-3.5" strokeWidth={1.75} />
        </button>
      )}
    </span>
  );
}

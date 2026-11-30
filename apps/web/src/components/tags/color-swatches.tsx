import { cn } from '@paperstack/ui/lib/cn';
import { Check } from 'lucide-react';
import { type TagColor, tagColorNames, tagDotClasses } from '@/tag-colors';

/**
 * The 12 tag colors as round buttons to pick from; the picked one carries a check. One row of 12
 * on wider screens, or always two rows of 6 when `narrow` (in a narrow panel).
 */
export function ColorSwatches({
  value,
  onPick,
  narrow = false,
}: {
  value: TagColor;
  onPick: (color: TagColor) => void;
  narrow?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Color"
      className={cn('grid w-max grid-cols-6 gap-1.5', !narrow && 'sm:grid-cols-12')}
    >
      {tagColorNames.map((color) => (
        <button
          key={color}
          type="button"
          role="radio"
          aria-checked={value === color}
          aria-label={color}
          title={color}
          onClick={() => {
            onPick(color);
          }}
          className={cn(
            'grid size-6 place-items-center rounded-full text-white outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
            tagDotClasses[color],
            value === color
              ? 'ring-2 ring-accent ring-offset-2 ring-offset-surface'
              : 'hover:scale-110 motion-reduce:hover:scale-100',
          )}
        >
          {value === color && <Check className="size-3.5" strokeWidth={3} />}
        </button>
      ))}
    </div>
  );
}

import { Button } from '@paperstack/ui/components/button';
import { ArrowDown, LoaderCircle } from 'lucide-react';

/**
 * The foot of a list shown a page at a time, while there are more pages: "Show more" (or
 * `label`; spinning while `loading`), with `failedText` above it after a page could not be loaded.
 */
export function ShowMore({
  loading,
  failed,
  failedText,
  onClick,
  label = 'Show more',
}: {
  loading: boolean;
  failed: boolean;
  failedText: string;
  onClick: () => void;
  label?: string;
}) {
  return (
    <div className="flex flex-col items-center gap-2 border-t border-line p-4">
      {failed && (
        <p role="alert" className="text-sm text-danger">
          {failedText}
        </p>
      )}
      <Button disabled={loading} focusableWhenDisabled onClick={onClick}>
        {loading ? <LoaderCircle className="animate-spin" /> : <ArrowDown />}
        {label}
      </Button>
    </div>
  );
}

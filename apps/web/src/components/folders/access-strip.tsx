import { Avatar } from '@paperstack/ui/components/avatar';
import { Button } from '@paperstack/ui/components/button';
import { cn } from '@paperstack/ui/lib/cn';
import { accessStrip, facesShown, type FolderAccess } from '@/folder-access';

/** How many faces the strip shows before "+N": more on wider screens, at most 3 on phones. */
const mostFaces = 5;
const mostFacesOnPhones = 3;

/**
 * The plain-words strip under a limited folder's title: how many people can see it besides the
 * Owner and Admins, their faces, and Change, which `onOpen` the "Who has access" panel (only
 * people who manage the folder get the strip). On phones it stays one line: the
 * short words, at most 3 faces then "+N", and the button at the end, never cut off.
 */
export function AccessStrip({
  access,
  name,
  onOpen,
}: {
  access: FolderAccess;
  /** The folder's name, as the sentence says it. */
  name: string;
  onOpen: () => void;
}) {
  const { sentence, short, faces } = accessStrip(access, name);
  const { shown, more } = facesShown(faces, mostFaces);
  const moreOnPhones = facesShown(faces, mostFacesOnPhones).more;
  return (
    <div
      data-access-strip
      className="mx-4 flex flex-nowrap items-center gap-3 rounded-panel border border-line bg-surface py-1.5 pr-1.5 pl-3 text-sm sm:mx-5"
    >
      {faces.length > 0 && (
        <span aria-hidden className="flex shrink-0 items-center -space-x-1.5">
          {shown.map((user, at) => (
            <span
              key={user.id}
              title={user.name}
              className={cn(
                'rounded-full bg-surface ring-2 ring-surface',
                at >= mostFacesOnPhones && 'max-sm:hidden',
              )}
            >
              <Avatar name={user.name} size="sm" />
            </span>
          ))}
          {more > 0 && (
            <span className="pl-2.5 text-xs text-ink-3 max-sm:hidden">{`+${String(more)}`}</span>
          )}
          {moreOnPhones > 0 && (
            <span className="pl-2.5 text-xs text-ink-3 sm:hidden">{`+${String(moreOnPhones)}`}</span>
          )}
        </span>
      )}
      <p className="min-w-0 flex-1 truncate text-ink-2">
        <span className="max-sm:hidden">{sentence}</span>
        <span className="sm:hidden">{short}</span>
      </p>
      <Button variant="ghost" size="sm" className="shrink-0" onClick={onOpen}>
        Change
      </Button>
    </div>
  );
}

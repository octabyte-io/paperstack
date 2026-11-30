import {
  CalendarClock,
  CalendarDays,
  CircleChevronDown,
  Hash,
  Link,
  ListChecks,
  type LucideIcon,
  ToggleLeft,
  Type,
  UserRound,
} from 'lucide-react';
import { type Field, type FieldType, fieldKindLabel } from '@/field-list';

/** Each type's icon. */
export const fieldTypeIcons: Record<FieldType, LucideIcon> = {
  text: Type,
  number: Hash,
  user: UserRound,
  select: CircleChevronDown,
  multi_select: ListChecks,
  date: CalendarDays,
  date_time: CalendarClock,
  link: Link,
  yes_no: ToggleLeft,
};

/** A field's type as a small grey label with its icon: "Text", "User · many". */
export function FieldTypeBadge({ field }: { field: Field }) {
  const Icon = fieldTypeIcons[field.type];
  return (
    <span className="inline-flex h-5.5 shrink-0 items-center gap-1 rounded-full bg-hover px-2 text-xs font-medium whitespace-nowrap text-ink-2">
      <Icon aria-hidden className="size-3" strokeWidth={2} />
      {fieldKindLabel(field)}
    </span>
  );
}

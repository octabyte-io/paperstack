// A time of day typed as hours and minutes on the 24-hour clock, with no seconds: `09:30`, `9:30`
// or `0930`. It names no time zone: the caller says which one it is read in.

export type CalendarTime = { hours: number; minutes: number };

export type TypedTime = { time: CalendarTime } | { problem: string };

/** The most a time box takes: `HH:MM`, so seconds can't be typed. */
export const timeBoxLength = 5;

/** Reads what was typed; `null` when nothing was typed. */
export function readTypedTime(text: string): TypedTime | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const parts = /^(\d{1,2}):?(\d{2})$/.exec(trimmed);
  const hours = Number(parts?.[1]);
  const minutes = Number(parts?.[2]);
  if (parts === null || hours > 23 || minutes > 59) return { problem: 'Enter a time like 09:30.' };
  return { time: { hours, minutes } };
}

/** The time as the box shows it, such as `09:05`. */
export function timeInBox({ hours, minutes }: CalendarTime): string {
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

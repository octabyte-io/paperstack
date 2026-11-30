/**
 * The colours of each message tone: something went wrong (red), wait (amber), done (green) or a
 * note (blue). `box` is a tinted border and background, `text` the matching icon or text colour.
 */
export const toneClasses = {
  danger: { box: 'border-danger/30 bg-danger/10', text: 'text-danger' },
  warning: { box: 'border-warning/30 bg-warning/10', text: 'text-warning' },
  success: { box: 'border-success/30 bg-success/10', text: 'text-success' },
  info: { box: 'border-accent/30 bg-accent/10', text: 'text-accent' },
} satisfies Record<string, { box: string; text: string }>;

/** How a message reads, one of {@link toneClasses}. */
export type Tone = keyof typeof toneClasses;

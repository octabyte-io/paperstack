import type { AlertTone } from '@paperstack/ui/components/alert';

/** The note a Team panel action (on an invite or a person) leaves under its button. */
export interface ActionNote {
  tone: AlertTone;
  title: string;
  text: string;
}

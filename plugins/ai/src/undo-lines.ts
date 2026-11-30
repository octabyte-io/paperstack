// What Undo of an Automatic fill says when it can't undo a line, in the same words whether the
// section finds out first or AI's `undo` call refuses it: the value was changed since, or someone
// undid it already.

/** `text` with its first letter capital, to start a sentence. */
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Why the line of value `name` can't be undone: the document's value was changed since. */
export const changedSinceLine = (name: string) =>
  `${capital(name)} was changed since, so it can’t be undone here.`;

/** Why a line can't be undone: someone undid it already. */
export const alreadyUndoneLine = 'Someone already undid this.';

// The one note "Accept all" in AI's "AI suggestions" section ends with: what it took, and each
// suggestion it couldn't take, and why, such as "Accepted the title and the description. Added 2 of
// 3 tags. 'Q3-2026' wasn't added: only someone who can create tags can add it. Saved 4 of 5
// fields. 'Customer' couldn't be saved." Suggestions that dropped out meanwhile are left out of it,
// as done. Each kind of suggestion sums itself up in its own sentences.

/** What "Accept all" did with one suggestion: taken, or why not. */
export interface Taken {
  /** The suggestion, as the note names it: "the title", a tag's or a field's name. */
  readonly what: string;
  /** Why it wasn't taken, in a plain sentence; none once it was. */
  readonly problem?: string;
}

/** `sentence` going on after a colon: its first letter small. */
const afterColon = (sentence: string) => sentence.charAt(0).toLowerCase() + sentence.slice(1);

/** The title and the description taken, then the sentence of each one that wasn't. */
function valuesSummary(values: readonly Taken[]): string[] {
  const done = values.filter(({ problem }) => problem === undefined).map(({ what }) => what);
  return [
    ...(done.length > 0 ? [`Accepted ${done.join(' and ')}.`] : []),
    ...values.flatMap(({ problem }) => (problem === undefined ? [] : [problem])),
  ];
}

/** How many of the tags were added, then why each one that wasn't. */
function tagsSummary(tags: readonly Taken[]): string[] {
  if (tags.length === 0) return [];
  const added = tags.filter(({ problem }) => problem === undefined).length;
  const count = `${String(tags.length)} ${tags.length === 1 ? 'tag' : 'tags'}`;
  return [
    added === tags.length ? `Added ${count}.` : `Added ${String(added)} of ${count}.`,
    ...tags.flatMap(({ what, problem }) =>
      problem === undefined ? [] : [`'${what}' wasn't added: ${afterColon(problem)}`],
    ),
  ];
}

/** How many of the field values were saved, then the sentence of each one that wasn't. */
function fieldsSummary(fields: readonly Taken[]): string[] {
  if (fields.length === 0) return [];
  const saved = fields.filter(({ problem }) => problem === undefined).length;
  const count = `${String(fields.length)} ${fields.length === 1 ? 'field' : 'fields'}`;
  return [
    saved === fields.length ? `Saved ${count}.` : `Saved ${String(saved)} of ${count}.`,
    ...fields.flatMap(({ problem }) => (problem === undefined ? [] : [problem])),
  ];
}

/**
 * The note summing up what "Accept all" did with the title, the description, the tags and the
 * field values.
 */
export function summaryOf({
  values,
  tags,
  fields,
}: {
  readonly values: readonly Taken[];
  readonly tags: readonly Taken[];
  readonly fields: readonly Taken[];
}): string {
  const sentences = [...valuesSummary(values), ...tagsSummary(tags), ...fieldsSummary(fields)];
  return sentences.length > 0 ? sentences.join(' ') : 'Nothing was left to accept.';
}

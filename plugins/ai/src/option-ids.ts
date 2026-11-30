// A multi-select value as AI keeps it and the section is answered it: the list of option ids as
// JSON text, read and written the same way on the server and in the section.

/** The option ids of a multi-select value as AI keeps it; none when it isn't one. */
export function optionIdsOf(value: string): string[] {
  try {
    const read: unknown = JSON.parse(value);
    return Array.isArray(read) && read.every((id) => typeof id === 'string') ? read : [];
  } catch {
    return [];
  }
}

/** The multi-select value AI keeps for the option ids `ids`, in their order. */
export const formatOptionIds = (ids: readonly string[]): string => JSON.stringify(ids);

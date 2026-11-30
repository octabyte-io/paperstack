// AI's one rule for whether a tag name the AI suggests is one of the organization's tags or a new
// tag, used when the answer comes back and again at Accept. Only for AI suggestions: tags made by
// hand keep the api's own rule, where only case is ignored.

/** One of the organization's tags, as matching needs it. */
export interface OrganizationTag {
  readonly id: string;
  readonly name: string;
  readonly documentCount: number;
}

/** What a suggested name is: one of the organization's tags, by id, or a new tag, by its name. */
export type MatchedTag =
  | { readonly kind: 'existing'; readonly tagId: string }
  | { readonly kind: 'new'; readonly name: string };

/** The longest tag name PaperStack keeps, in characters (code points). */
const tagNameMaxLength = 50;

const cleaned = (name: string) => name.replace(/\s+/gu, ' ').trim();

const basic = (name: string) => cleaned(name).toLowerCase();

/**
 * `name` in lower case with every character that isn't a letter or digit removed (Unicode letters
 * and digits kept, so "Größe" stays a word): "Q3 2026", "q3-2026" and "Q3_2026" all fold to
 * "q32026". Two names with the same folded form are the same tag to AI.
 */
export const foldedTagName = (name: string) =>
  name
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');

/** Most documents first, then by name ignoring case (then id). */
export function mostUsedFirst(one: OrganizationTag, other: OrganizationTag): number {
  if (one.documentCount !== other.documentCount) return other.documentCount - one.documentCount;
  const [oneName, otherName] = [basic(one.name), basic(other.name)];
  if (oneName !== otherName) return oneName < otherName ? -1 : 1;
  return one.id < other.id ? -1 : 1;
}

/** The organization's tag `name` (already cleaned) is, if any: a basic match first. */
function tagNamed(name: string, tags: readonly OrganizationTag[]): OrganizationTag | undefined {
  const basicMatch = tags.find((tag) => basic(tag.name) === basic(name));
  if (basicMatch) return basicMatch;
  const folded = foldedTagName(name);
  if (folded === '') return undefined;
  return tags.filter((tag) => foldedTagName(tag.name) === folded).sort(mostUsedFirst)[0];
}

/**
 * The suggested `names`, in the AI's order, each matched to one of the organization's `tags` or
 * marked new: each name cleaned as tag names are (trimmed, spaces squeezed), names empty or over
 * the 50 characters a tag may have dropped. A name matches a tag equal to it ignoring case (the
 * basic match), else one with the same folded form (see `foldedTagName`), the most-used then first
 * by name of those. Nothing else: "Invoices" is not "Invoice". A match is kept by the tag's id, a
 * new tag by its cleaned name as the AI spelled it; whatever the AI said about new or existing
 * plays no part.
 */
export function matchTagNames(
  names: readonly string[],
  tags: readonly OrganizationTag[],
): MatchedTag[] {
  return names
    .map(cleaned)
    .filter((name) => name !== '' && Array.from(name).length <= tagNameMaxLength)
    .map((name) => {
      const match = tagNamed(name, tags);
      return match ? { kind: 'existing', tagId: match.id } : { kind: 'new', name };
    });
}

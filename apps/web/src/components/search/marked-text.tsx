import { markMatches } from '@/search-marks';

/** `text` with the parts the search words `words` matched in bold, in the text's own colour. */
export function MarkedText({ text, words }: { text: string; words: string }) {
  return markMatches(text, words).map((part, index) =>
    part.matched ? (
      <strong key={index} className="font-bold">
        {part.text}
      </strong>
    ) : (
      part.text
    ),
  );
}

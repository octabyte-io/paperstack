// The one way root scripts put plain text into a regular expression. The api, web and packages, which can't
// import root scripts, keep their own.

/** `text` with the characters a regular expression reads as special escaped, `/` included. */
export const literal = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\/]/gu, '\\$&');

import type { Scope } from '../roles/scopes.js';

// The scopes as the `paperstack plugin` commands show them, in the words Settings → Plugins uses:
// what each lets a plugin do, and whether it is strong (it changes things or does what can't be
// undone, rather than only seeing them). The web keeps its own copy (apps/web/src/access-tokens.ts):
// scope-words.test.ts keeps the two equal.

const scopeWords: Record<Scope, { words: string; strong: boolean }> = {
  'documents:read': { words: 'See and download documents', strong: false },
  'documents:write': { words: 'Upload, change and delete documents', strong: true },
  'folders:write': { words: 'Make, change and delete folders', strong: true },
  'tags:write': { words: 'Make and change tags', strong: true },
  'fields:write': { words: 'Make and change fields', strong: true },
  'access:write': { words: 'Change who can see folders and documents', strong: true },
  'trash:delete': { words: 'Delete documents in the trash for good', strong: true },
  'team:read': { words: 'See the team and invites', strong: false },
  'audit:read': { words: 'See the audit log', strong: false },
};

/** One line per scope of `scopes`: the scope, its words, and "strong" after a strong one. */
export function scopeLines(scopes: readonly Scope[]): string[] {
  const width = Math.max(...scopes.map((scope) => scope.length)) + 3;
  const wordsWidth = Math.max(...scopes.map((scope) => scopeWords[scope].words.length)) + 3;
  return scopes.map((scope) => {
    const { words, strong } = scopeWords[scope];
    return `  ${scope.padEnd(width)}${strong ? `${words.padEnd(wordsWidth)}strong` : words}`;
  });
}

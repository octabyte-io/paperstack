// Whether a component's license makes PaperStack pass its source on: whether its SPDX expression
// names a GPL, LGPL, AGPL or MPL license that applies whichever way it is taken. A choice (`OR`) is
// copyleft only when every choice is, since PaperStack may take a permissive one; a combination
// (`AND`) is copyleft when any part is. `AND` binds tighter than `OR`, as in SPDX.

const copyleftId = /\b(A|L)?GPL|\bMPL\b/i;

/** Reads one expression from `tokens`, from `at`; gives back whether it is copyleft and where it ends. */
function readChoice(tokens: readonly string[], at: number): [boolean, number] {
  let [copyleft, next] = readCombination(tokens, at);
  while (tokens[next] === 'OR') {
    const [choice, after] = readCombination(tokens, next + 1);
    copyleft &&= choice;
    next = after;
  }
  return [copyleft, next];
}

function readCombination(tokens: readonly string[], at: number): [boolean, number] {
  let [copyleft, next] = readLicense(tokens, at);
  while (tokens[next] === 'AND') {
    const [part, after] = readLicense(tokens, next + 1);
    copyleft ||= part;
    next = after;
  }
  return [copyleft, next];
}

function readLicense(tokens: readonly string[], at: number): [boolean, number] {
  if (tokens[at] === '(') {
    const [copyleft, next] = readChoice(tokens, at + 1);
    return [copyleft, tokens[next] === ')' ? next + 1 : next];
  }
  const id = tokens[at] ?? '';
  // `<license> WITH <exception>`: the exception adds permissions, it leaves the license copyleft.
  return [copyleftId.test(id), tokens[at + 1] === 'WITH' ? at + 3 : at + 1];
}

export function isCopyleft(expression: string): boolean {
  const tokens = expression
    .replace(/([()])/g, ' $1 ')
    .split(/\s+/)
    .filter(Boolean);
  return tokens.length > 0 && readChoice(tokens, 0)[0];
}

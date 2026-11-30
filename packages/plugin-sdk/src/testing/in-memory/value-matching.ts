// Whether a document meets a plain condition, as the real api's SQL judges it: a field's value
// (`ValueMatch`, from the documents list's field filter or a search's field words), and a search's
// other conditions (tags, file types, who uploaded it, when). `not` turns a condition around, so a
// document with no value counts as not matching.
import {
  dayStartIn,
  type PlainCondition,
  type SearchCondition,
  type ValueMatch,
} from '@paperstack/document-rules';

import { optionIdsIn } from './field-answers.js';
import { currentOf, type StoredDocument, type StoredValue } from './world.js';

/** Whether `a` compares with `b` as `op` says, both plain decimal numbers. */
function compareNumbers(op: '=' | '<' | '>' | '<=' | '>=', a: number, b: number): boolean {
  switch (op) {
    case '=':
      return a === b;
    case '<':
      return a < b;
    case '>':
      return a > b;
    case '<=':
      return a <= b;
    case '>=':
      return a >= b;
  }
}

/** Whether a stored value (there is one) matches `match`, a date and time's days judged in `timeZone`. */
function valueMatches(match: ValueMatch, value: StoredValue, timeZone: string): boolean {
  const text = typeof value === 'string' ? value : '';
  switch (match.kind) {
    case 'filled':
      return true;
    case 'is':
      return text.toLowerCase() === match.value.toLowerCase();
    case 'contains':
      return text.toLowerCase().includes(match.value.toLowerCase());
    case 'compare':
      return compareNumbers(match.op, Number(text), Number(match.value));
    case 'between':
      return Number(text) >= Number(match.from) && Number(text) <= Number(match.to);
    case 'days': {
      if (match.type === 'date') {
        return (
          (match.from === undefined || text >= match.from) &&
          (match.to === undefined || text < match.to)
        );
      }
      const at = Date.parse(text);
      return (
        (match.from === undefined || at >= dayStartIn(match.from, timeZone)) &&
        (match.to === undefined || at < dayStartIn(match.to, timeZone))
      );
    }
    case 'yes_no':
      return value === match.value;
    case 'any':
    case 'all': {
      const held = optionIdsIn(value);
      return match.kind === 'any'
        ? match.ids.some((id) => held.includes(id))
        : match.ids.every((id) => held.includes(id));
    }
  }
}

/** Whether `document` meets `condition` on its field `fieldId`'s value. */
export function meetsCondition(
  document: StoredDocument,
  condition: PlainCondition,
  timeZone: string,
): boolean {
  const value = document.values.get(condition.fieldId);
  const met = value !== undefined && valueMatches(condition, value, timeZone);
  return condition.not ? !met : met;
}

/** Whether `document` meets a search's `condition`. */
export function meetsSearchCondition(
  document: StoredDocument,
  condition: SearchCondition,
): boolean {
  switch (condition.on) {
    case 'field':
      return meetsCondition(
        document,
        { ...condition.match, fieldId: condition.fieldId, not: condition.not },
        condition.timeZone ?? 'UTC',
      );
    case 'tags': {
      const met =
        condition.kind === 'filled'
          ? document.tagIds.size > 0
          : condition.ids.some((id) => document.tagIds.has(id));
      return condition.not ? !met : met;
    }
    case 'file_types': {
      const { mimeType } = currentOf(document);
      const met = condition.mimeTypes.some((type) =>
        type.endsWith('/*') ? mimeType.startsWith(type.slice(0, -1)) : mimeType === type,
      );
      return condition.not ? !met : met;
    }
    case 'uploaded_by': {
      const met = condition.ids.includes(document.createdBy.id);
      return condition.not ? !met : met;
    }
    case 'uploaded': {
      const at = Date.parse(document.createdAt.shown);
      const met =
        (condition.from === null || at >= Date.parse(condition.from)) &&
        (condition.to === null || at < Date.parse(condition.to));
      return condition.not ? !met : met;
    }
  }
}

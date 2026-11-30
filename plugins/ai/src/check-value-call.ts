// AI's `check-value` call, from its "AI suggestions" section: before a person accepts a field
// value suggestion they changed with Edit, checks the edited value with PaperStack's own rule for
// the field's type (the one the api saves values by; a date and time arrives with the person's
// offset, see `moment-value.ts`), so the section never sends a value that
// would be refused, and shows the rule's own message under the input instead. It answers the value
// as the api would save it, or the message refusing it. A read call, as it changes nothing: the
// section writes the value itself, as the person (ADR 0123).
import {
  type CallFacts,
  GiveUp,
  type HandlerContext,
  type JsonValue,
} from '@octabyte-io/paperstack-plugin-sdk';
import { and, eq } from 'drizzle-orm';

import { documentIdOf, isId, isRecord } from './call-input.js';
import { aiSuggestions } from './data/ai-suggestions.js';
import { isSuggestedType, valueKindOf } from './field-value-kinds.js';
import { organizationFieldsOf } from './suggested-fields.js';

/** The suggestion id and the edited value `input` sends. */
function editedOf(input: JsonValue): { id: string; value: string } {
  const { id, value } = isRecord(input) ? input : {};
  if (!isId(id) || typeof value !== 'string') {
    throw new GiveUp('Send the id of a field value suggestion and the value to check.');
  }
  return { id, value };
}

/** AI's `check-value` call. */
export async function checkValueCall(call: CallFacts, ctx: HandlerContext): Promise<JsonValue> {
  const documentId = documentIdOf(call);
  const { id, value } = editedOf(call.input);
  const [row] = await ctx.db
    .select()
    .from(aiSuggestions)
    .where(
      and(
        eq(aiSuggestions.documentId, documentId),
        eq(aiSuggestions.id, id),
        eq(aiSuggestions.kind, 'field'),
      ),
    );
  if (row === undefined) throw new GiveUp('This suggestion no longer exists.');
  const field = (await organizationFieldsOf(ctx)).find((each) => each.id === row.fieldId);
  if (field === undefined || !isSuggestedType(field.type)) {
    throw new GiveUp('This field no longer exists.');
  }
  const { check } = valueKindOf(field.type);
  if (check === undefined) throw new GiveUp('Pick one of the field’s options instead.');
  return check(value);
}

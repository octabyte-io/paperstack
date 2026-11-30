import { Injectable } from '@nestjs/common';
import {
  chosenOptionRule,
  type TextValueType,
  valueRules,
  yesNoRule,
} from '@paperstack/document-rules';
import { and, eq, ne, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { validationFailed } from '../api-pattern/validation.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database, type Transaction } from '../database/database.js';
import {
  documents,
  documentSelectValues,
  documentUserValues,
  documentYesNoValues,
  fieldOptions,
  fields,
  type OptionFieldType,
  users,
} from '../database/schema/index.js';
import { fieldNotFound, isFieldId } from '../fields/field-not-found.js';
import { everyValue, valueTables } from '../fields/field-values.js';
import { fieldHasNoOptions, isOptionId, optionNotFound } from '../fields/option-not-found.js';
import { saveUsers } from '../fields/user-values.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { SightService } from '../sight/sight.service.js';
import type { Document, SetValueInput } from './documents.schemas.js';
import { DocumentsService } from './documents.service.js';
import { lockDocumentInUse } from './lock-document.js';
import { useFieldCall, useOptionCalls } from './value-calls.js';

/** The field types whose value this service sets and clears. */
type ValueType = TextValueType | 'user' | OptionFieldType | 'yes_no';

/**
 * A document's values, changed one field at a time (see the ADR on field values living in one
 * table per type). Setting and clearing are idempotent and answer the whole document; unlike tags,
 * a value is content, so a real change moves the document's updated time and updated-by. A real
 * change records `document.field_set`, or `document.field_cleared` when no value is left, with the
 * field's name and the value before and after, and sends `document.value_changed` with the field's
 * id and the value before and after in ids and short values, an empty `to` when cleared (see
 * {@link valueOf}); one that changes nothing records nothing.
 */
@Injectable()
export class DocumentValuesService {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    private readonly documents: DocumentsService,
    private readonly audit: AuditRecorder,
    private readonly sight: SightService,
  ) {}

  /**
   * Sets one of the organization's fields on one of its documents in use, by the field type's rules:
   * text for text, number, date and link fields, where text empty once trimmed clears it (a value
   * of another kind gets the type's own message); a list of user ids for
   * a user field, where an empty list clears it; the id of the one option chosen for a select field,
   * replacing any other; `true` or `false` for a yes/no field, which only `DELETE` clears. A refused
   * value answers `400 validation_failed` on `value`, an id that is not one of the select field's
   * options `404 option_not_found`, and a multi-select field, whose options are added and removed
   * one at a time, `400 use_option_calls`; each changes nothing.
   */
  set(
    signedIn: SignedInContext,
    documentId: string,
    fieldId: string,
    value: SetValueInput['value'],
  ) {
    const { organizationId } = signedIn.membership;
    return this.change(signedIn, documentId, fieldId, (tx, field) => {
      if (field.type === 'multi_select') throw useOptionCalls();
      if (field.type === 'user') return saveUsers(tx, organizationId, documentId, field, value);
      if (field.type === 'yes_no') {
        const answer = checked(yesNoRule, value);
        return saveValue(tx, documentYesNoValues, documentId, fieldId, answer);
      }
      if (field.type === 'select') {
        return chooseOption(tx, documentId, fieldId, checked(chosenOptionRule, value));
      }
      const text = checked(valueRules[field.type], value);
      if (text === null) return clearValue(tx, field.type, documentId, fieldId);
      return saveValue(tx, valueTables[field.type], documentId, fieldId, text);
    });
  }

  /** Clears one of the organization's fields on one of its documents in use; no value is fine. */
  clear(signedIn: SignedInContext, documentId: string, fieldId: string) {
    return this.change(signedIn, documentId, fieldId, (tx, field) =>
      clearValue(tx, field.type, documentId, fieldId),
    );
  }

  /**
   * Adds one option to a multi-select field's value on one of the organization's documents in use;
   * already there is fine. Refused as {@link DocumentValuesService.removeOption} is.
   */
  addOption(signedIn: SignedInContext, documentId: string, fieldId: string, optionId: string) {
    return this.change(signedIn, documentId, fieldId, async (tx, field) => {
      await lockOption(tx, multiSelect(field), optionId);
      const added = await tx
        .insert(documentSelectValues)
        .values({ documentId, fieldId, optionId })
        .onConflictDoNothing()
        .returning({ optionId: documentSelectValues.optionId });
      return added.length > 0;
    });
  }

  /**
   * Removes one option from a multi-select field's value on one of the organization's documents in
   * use, keeping the others; not there is fine. A select field answers `400 use_field_call`, a
   * field without options `400 field_has_no_options`, and an id that is not one of the field's
   * options `404 option_not_found`, as when adding.
   */
  removeOption(signedIn: SignedInContext, documentId: string, fieldId: string, optionId: string) {
    return this.change(signedIn, documentId, fieldId, async (tx, field) => {
      await lockOption(tx, multiSelect(field), optionId);
      const removed = await tx
        .delete(documentSelectValues)
        .where(
          and(
            eq(documentSelectValues.documentId, documentId),
            eq(documentSelectValues.fieldId, fieldId),
            eq(documentSelectValues.optionId, optionId),
          ),
        )
        .returning({ optionId: documentSelectValues.optionId });
      return removed.length > 0;
    });
  }

  /**
   * Saves the field's value with `save`, which answers whether the stored value really changed,
   * moving the document's updated time only then, and answers the document. The document is
   * checked first, then the field, then the value.
   */
  private async change(
    signedIn: SignedInContext,
    documentId: string,
    fieldId: string,
    save: (tx: Transaction, field: LockedField) => Promise<boolean>,
  ): Promise<Document> {
    const { organizationId } = signedIn.membership;
    await this.database.db.transaction(async (tx) => {
      const sight = await this.sight.of(signedIn, tx);
      const { title } = await lockDocumentInUse(tx, sight, organizationId, documentId, 'edit');
      const field = await lockField(tx, organizationId, fieldId);
      const before = await valueOf(tx, documentId, field);
      if (!(await save(tx, field))) return;
      const after = await valueOf(tx, documentId, field);
      await tx
        .update(documents)
        .set({ updatedAt: this.clock.now(), updatedBy: signedIn.user.id })
        .where(eq(documents.id, documentId));
      await this.audit.record(tx, signedIn, {
        activity: after.shown === null ? 'document.field_cleared' : 'document.field_set',
        subject: { kind: 'document', id: documentId, name: title },
        details: { field: field.name, value: { from: before.shown, to: after.shown } },
        event: { fieldId: field.id, changes: { value: { from: before.short, to: after.short } } },
      });
    });
    return this.documents.get(signedIn, documentId);
  }
}

/** A field as a value change needs it. */
interface LockedField {
  id: string;
  name: string;
  type: ValueType;
  allowMultiple: boolean;
}

/**
 * Locks one of the organization's fields against being deleted, or its `allowMultiple` changed,
 * until `tx` ends and answers it. A malformed, unknown, deleted or another organization's field
 * answers `404 field_not_found`.
 */
async function lockField(
  tx: Transaction,
  organizationId: string,
  fieldId: string,
): Promise<LockedField> {
  if (!isFieldId(fieldId)) throw fieldNotFound();
  const [field] = await tx
    .select({
      id: fields.id,
      name: fields.name,
      type: fields.type,
      allowMultiple: fields.allowMultiple,
    })
    .from(fields)
    .where(and(eq(fields.id, fieldId), eq(fields.organizationId, organizationId)))
    .for('key share');
  if (!field) throw fieldNotFound();
  return field;
}

/** A field's value on a document, or `null` when there is none. */
type Value = string | boolean | string[] | null;

/**
 * A field's value on a document twice over: `shown` as its audit entries keep it, with names, and
 * `short` as its event holds it, with ids. Both are `null` when there is none. Text is as the
 * document answers it in both (a number as plain decimal text, a date as `2026-03-12`), and a
 * yes/no answer `true` or `false`; a user field's users are by name and by id in stored order, a
 * select field's option by name and by id, and a multi-select field's options by name and by id in
 * the field's option order.
 */
async function valueOf(
  tx: Transaction,
  documentId: string,
  field: LockedField,
): Promise<{ shown: Value; short: Value }> {
  const same = (value: Value) => ({ shown: value, short: value });
  if (field.type === 'yes_no') {
    const [answer] = await tx
      .select({ value: documentYesNoValues.value })
      .from(documentYesNoValues)
      .where(
        and(
          eq(documentYesNoValues.documentId, documentId),
          eq(documentYesNoValues.fieldId, field.id),
        ),
      );
    return same(answer?.value ?? null);
  }
  if (field.type === 'user') {
    const named = await tx
      .select({ id: users.id, name: users.name })
      .from(documentUserValues)
      .innerJoin(users, eq(users.id, documentUserValues.userId))
      .where(
        and(
          eq(documentUserValues.documentId, documentId),
          eq(documentUserValues.fieldId, field.id),
        ),
      )
      .orderBy(documentUserValues.position);
    return allOf(named);
  }
  if (field.type === 'select' || field.type === 'multi_select') {
    const chosen = await tx
      .select({ id: fieldOptions.id, name: fieldOptions.name })
      .from(documentSelectValues)
      .innerJoin(fieldOptions, eq(fieldOptions.id, documentSelectValues.optionId))
      .where(
        and(
          eq(documentSelectValues.documentId, documentId),
          eq(documentSelectValues.fieldId, field.id),
        ),
      )
      .orderBy(fieldOptions.position, fieldOptions.id);
    return field.type === 'select' ? firstOf(chosen) : allOf(chosen);
  }
  const { rows } = await tx.execute<{ value: string }>(
    sql`select valued.value from ${everyValue} as valued
        where valued.document_id = ${documentId} and valued.field_id = ${field.id}`,
  );
  return same(rows[0]?.value ?? null);
}

/**
 * Named things making up a value, all in order, by name (`shown`) and by id (`short`); `null` when
 * there are none.
 */
function allOf(named: { id: string; name: string }[]): { shown: Value; short: Value } {
  if (named.length === 0) return { shown: null, short: null };
  return { shown: named.map(({ name }) => name), short: named.map(({ id }) => id) };
}

/**
 * The first of named things making up a one-thing value, by name (`shown`) and by id (`short`);
 * `null` when there is none.
 */
function firstOf(named: { id: string; name: string }[]): { shown: Value; short: Value } {
  const [first] = named;
  return first ? { shown: first.name, short: first.id } : { shown: null, short: null };
}

/** `value` as `rule` reads it, or the `400` refusing it with the rule's messages on `value`. */
function checked<T>(rule: z.ZodType<T>, value: unknown): T {
  const read = rule.safeParse(value);
  if (read.success) return read.data;
  throw validationFailed(
    read.error.issues.map((issue) => ({ field: 'value', message: issue.message })),
  );
}

/** A table holding one value per (document, field). */
type OneValueTable = (typeof valueTables)[TextValueType] | typeof documentYesNoValues;

/** Saves a value; true when the stored value changed (a new value, or a different one). */
async function saveValue(
  tx: Transaction,
  table: OneValueTable,
  documentId: string,
  fieldId: string,
  value: string | boolean,
): Promise<boolean> {
  const written = await tx
    .insert(table)
    .values({ documentId, fieldId, value })
    .onConflictDoUpdate({
      target: [table.documentId, table.fieldId],
      set: { value },
      setWhere: sql`${table.value}::text is distinct from excluded.value::text`,
    })
    .returning({ fieldId: table.fieldId });
  return written.length > 0;
}

/**
 * Makes `optionId` the one option chosen in select field `fieldId`, removing any other; true when
 * that changed what is chosen. The document is locked, so choices at once end with exactly one. An
 * id that is not one of the field's options answers `404 option_not_found`.
 */
async function chooseOption(
  tx: Transaction,
  documentId: string,
  fieldId: string,
  optionId: string,
): Promise<boolean> {
  await lockOption(tx, fieldId, optionId);
  const ofField = and(
    eq(documentSelectValues.documentId, documentId),
    eq(documentSelectValues.fieldId, fieldId),
  );
  const removed = await tx
    .delete(documentSelectValues)
    .where(and(ofField, ne(documentSelectValues.optionId, optionId)))
    .returning({ optionId: documentSelectValues.optionId });
  const added = await tx
    .insert(documentSelectValues)
    .values({ documentId, fieldId, optionId })
    .onConflictDoNothing()
    .returning({ optionId: documentSelectValues.optionId });
  return removed.length > 0 || added.length > 0;
}

/**
 * The id of `field` when it is a multi-select field, whose options the per-option calls add and
 * remove; a select field answers `400 use_field_call`, any other type `400 field_has_no_options`.
 */
function multiSelect(field: LockedField): string {
  if (field.type === 'select') throw useFieldCall();
  if (field.type !== 'multi_select') throw fieldHasNoOptions();
  return field.id;
}

/**
 * Locks option `optionId` of field `fieldId` against being removed until `tx` ends. An id that is
 * not one of the field's options (malformed, unknown, removed, another field's or organization's)
 * answers `404 option_not_found`.
 */
async function lockOption(tx: Transaction, fieldId: string, optionId: string): Promise<void> {
  if (!isOptionId(optionId)) throw optionNotFound();
  const [option] = await tx
    .select({ id: fieldOptions.id })
    .from(fieldOptions)
    .where(and(eq(fieldOptions.id, optionId), eq(fieldOptions.fieldId, fieldId)))
    .for('key share');
  if (!option) throw optionNotFound();
}

/** Where a type's values are stored. */
const tableOf = (type: ValueType) => {
  if (type === 'user') return documentUserValues;
  if (type === 'select' || type === 'multi_select') return documentSelectValues;
  if (type === 'yes_no') return documentYesNoValues;
  return valueTables[type];
};

/** Clears a value, every user of a user field's; true when there was one. */
async function clearValue(
  tx: Transaction,
  type: ValueType,
  documentId: string,
  fieldId: string,
): Promise<boolean> {
  const table = tableOf(type);
  const removed = await tx
    .delete(table)
    .where(and(eq(table.documentId, documentId), eq(table.fieldId, fieldId)))
    .returning({ fieldId: table.fieldId });
  return removed.length > 0;
}

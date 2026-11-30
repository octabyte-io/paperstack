import { randomInt } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { fieldOptionsMax } from '@paperstack/limits';
import { and, asc, count, eq, ne, sql } from 'drizzle-orm';
import { ProblemException } from '../api-pattern/problem.js';
import { changedValues } from '../audit/changed-values.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database, type Transaction } from '../database/database.js';
import {
  fieldOptions,
  fields,
  hasOptions,
  type TagColor,
  tagColors,
} from '../database/schema/index.js';
import { fieldNotFound, isFieldId } from './field-not-found.js';
import { optionDocumentCount } from './field-values.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import type { Sight } from '../sight/sight.js';
import { SightService } from '../sight/sight.service.js';
import type { CreateOptionInput, FieldOption, UpdateOptionInput } from './fields.schemas.js';
import { movedOrder } from './moved-order.js';
import { fieldHasNoOptions, isOptionId, optionNotFound } from './option-not-found.js';

/** The `409` for a name another option of the field has: carrying that option, unless it went away. */
const optionNameTaken = (name: string, existing: FieldOption | undefined) =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'option_name_taken',
    `An option named '${existing?.name ?? name}' already exists.`,
    { members: existing && { option: existing } },
  );

const tooManyOptions = () =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'too_many_options',
    `A field can have at most ${String(fieldOptionsMax)} options.`,
  );

/** One of the 12 colors, picked at random. */
const randomColor = (): TagColor => tagColors[randomInt(tagColors.length)] ?? 'gray';

/**
 * The columns an option is answered with, counting the documents `sight` sees. The option's id is
 * named in full: in a query on `field_options` alone it comes out unqualified, and would name the
 * document's id inside the count.
 */
const optionColumns = (sight: Sight) => ({
  id: fieldOptions.id,
  name: fieldOptions.name,
  color: fieldOptions.color,
  documentCount: optionDocumentCount(sql`"field_options"."id"`, sight),
});

/**
 * The field's option named `name` ignoring case, leaving out the option `except`, if there is one,
 * counting what `sight` sees.
 */
async function optionNamed(
  tx: Transaction,
  fieldId: string,
  sight: Sight,
  name: string,
  except?: string,
): Promise<FieldOption | undefined> {
  const [option] = await tx
    .select(optionColumns(sight))
    .from(fieldOptions)
    .where(
      and(
        eq(fieldOptions.fieldId, fieldId),
        except === undefined ? undefined : ne(fieldOptions.id, except),
        eq(sql`lower(${fieldOptions.name})`, sql`lower(${name})`),
      ),
    );
  return option;
}

/**
 * Holds one of the organization's select or multi-select fields until the transaction ends, so
 * changes to its options that must see each other (the cap, positions) run one after another. A
 * malformed, unknown or another organization's field answers `404 field_not_found`; a field of a
 * type without options answers `400 field_has_no_options`. Answers the field's name.
 */
async function lockOptionField(
  tx: Transaction,
  organizationId: string,
  fieldId: string,
): Promise<{ name: string }> {
  if (!isFieldId(fieldId)) throw fieldNotFound();
  const [field] = await tx
    .select({ type: fields.type, name: fields.name })
    .from(fields)
    .where(and(eq(fields.id, fieldId), eq(fields.organizationId, organizationId)))
    .for('no key update');
  if (!field) throw fieldNotFound();
  if (!hasOptions(field.type)) throw fieldHasNoOptions();
  return { name: field.name };
}

/**
 * The options of select and multi-select fields. One option per name ignoring case in a field is
 * the database's to decide (its unique index); adding and changing hold the field's row, so adds at
 * once can neither pass the cap nor share a position, and moves at once can't leave two options in
 * one place.
 */
@Injectable()
export class FieldOptionsService {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    private readonly audit: AuditRecorder,
    private readonly sight: SightService,
  ) {}

  /**
   * Adds an option at the bottom of the field's order, with a random color unless one is given. A
   * name another option of the field has, ignoring case, answers `409 option_name_taken` carrying
   * that option; an option past the cap answers `409 too_many_options`. It records `option.created`
   * with the field's name and the option's color.
   */
  async add(signedIn: SignedInContext, fieldId: string, input: CreateOptionInput) {
    return this.database.db.transaction(async (tx): Promise<FieldOption> => {
      const field = await lockOptionField(tx, signedIn.membership.organizationId, fieldId);
      const [taken] = await tx
        .select({
          count: count(),
          last: sql<number>`coalesce(max(${fieldOptions.position}), 0)::int`,
        })
        .from(fieldOptions)
        .where(eq(fieldOptions.fieldId, fieldId));
      if ((taken?.count ?? 0) >= fieldOptionsMax) throw tooManyOptions();
      const now = this.clock.now();
      const [created] = await tx
        .insert(fieldOptions)
        .values({
          fieldId,
          name: input.name,
          color: input.color ?? randomColor(),
          position: (taken?.last ?? 0) + 1,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .returning({ id: fieldOptions.id, name: fieldOptions.name, color: fieldOptions.color });
      if (!created) {
        const sight = await this.sight.of(signedIn, tx);
        throw optionNameTaken(input.name, await optionNamed(tx, fieldId, sight, input.name));
      }
      await this.audit.record(tx, signedIn, {
        activity: 'option.created',
        subject: { kind: 'option', id: created.id, name: created.name },
        details: { field: field.name, color: created.color },
        event: { fieldId },
      });
      return { ...created, documentCount: 0 };
    });
  }

  /**
   * Renames, recolors and/or moves one of the field's options and answers it; documents keep it,
   * since they hold it by id. Renaming onto another option's name in the field ignoring case answers
   * `409 option_name_taken` carrying that option, never merging them; changing only the case of its
   * own name is fine. `before` puts it directly above that option of the field, or at the bottom when
   * `null`. A malformed, unknown, or another field's or organization's option id, as the option or
   * as `before`, answers `404 option_not_found`. A real change records `option.edited` with the
   * field's name and each changed value's `from` and `to` (its name, color, and place in the order
   * counting from 1); one that changes nothing records nothing.
   */
  async update(
    signedIn: SignedInContext,
    fieldId: string,
    optionId: string,
    change: UpdateOptionInput,
  ): Promise<FieldOption> {
    const { name, color, before } = change;
    return this.database.db.transaction(async (tx) => {
      const field = await lockOptionField(tx, signedIn.membership.organizationId, fieldId);
      if (!isOptionId(optionId) || (typeof before === 'string' && !isOptionId(before))) {
        throw optionNotFound();
      }
      const order = (
        await tx
          .select({ id: fieldOptions.id })
          .from(fieldOptions)
          .where(eq(fieldOptions.fieldId, fieldId))
          .orderBy(asc(fieldOptions.position), asc(fieldOptions.id))
      ).map((row) => row.id);
      if (!order.includes(optionId) || (typeof before === 'string' && !order.includes(before))) {
        throw optionNotFound();
      }
      const ours = eq(fieldOptions.id, optionId);
      const sight = await this.sight.of(signedIn, tx);
      if (name !== undefined) {
        const taken = await optionNamed(tx, fieldId, sight, name, optionId);
        if (taken) throw optionNameTaken(name, taken);
      }
      const [was] = await tx
        .select({ name: fieldOptions.name, color: fieldOptions.color })
        .from(fieldOptions)
        .where(ours);
      if (!was) throw optionNotFound();
      const ids = before === undefined ? order : movedOrder(order, optionId, before);
      const changed = changedValues(
        { ...was, place: order.indexOf(optionId) + 1 },
        { name, color, place: ids.indexOf(optionId) + 1 },
      );
      if (changed.name || changed.color) {
        await tx
          .update(fieldOptions)
          .set({ name: changed.name?.to, color: changed.color?.to, updatedAt: this.clock.now() })
          .where(ours);
      }
      if (changed.place) {
        await tx.execute(sql`
          update ${fieldOptions} set position = placed.position
          from unnest(${`{${ids.join(',')}}`}::uuid[]) with ordinality as placed(id, position)
          where ${fieldOptions.id} = placed.id and ${fieldOptions.position} <> placed.position`);
      }
      const [option] = await tx.select(optionColumns(sight)).from(fieldOptions).where(ours);
      if (!option) throw optionNotFound();
      if (Object.keys(changed).length > 0) {
        await this.audit.record(tx, signedIn, {
          activity: 'option.edited',
          subject: { kind: 'option', id: optionId, name: option.name },
          details: { field: field.name, ...changed },
          event: { fieldId, changes: changed },
        });
      }
      return option;
    });
  }

  /**
   * Removes one of the field's options for good. It comes off every document that has it, the
   * Trash included, through the foreign key; a multi-select keeps its other options, a select is
   * left empty. No document's updated time moves. There is no undo. A malformed, unknown, already
   * removed, or another field's or organization's option answers `404 option_not_found`. It records
   * `option.deleted` with the field's name and the option's color.
   */
  async remove(signedIn: SignedInContext, fieldId: string, optionId: string): Promise<void> {
    await this.database.db.transaction(async (tx) => {
      const field = await lockOptionField(tx, signedIn.membership.organizationId, fieldId);
      if (!isOptionId(optionId)) throw optionNotFound();
      const [removed] = await tx
        .delete(fieldOptions)
        .where(and(eq(fieldOptions.id, optionId), eq(fieldOptions.fieldId, fieldId)))
        .returning({ name: fieldOptions.name, color: fieldOptions.color });
      if (!removed) throw optionNotFound();
      await this.audit.record(tx, signedIn, {
        activity: 'option.deleted',
        subject: { kind: 'option', id: optionId, name: removed.name },
        details: { field: field.name, color: removed.color },
        event: { fieldId },
      });
    });
  }
}

import { HttpStatus, Injectable } from '@nestjs/common';
import { organizationFieldsMax } from '@paperstack/limits';
import { and, asc, count, countDistinct, eq, gt, ne, sql } from 'drizzle-orm';
import { ProblemException } from '../api-pattern/problem.js';
import { validationFailed } from '../api-pattern/validation.js';
import { changedValues } from '../audit/changed-values.js';
import { AuditRecorder, type NewAuditEntry } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database, type Queryable, type Transaction } from '../database/database.js';
import {
  documents,
  documentUserValues,
  fieldOptions,
  fields,
  type FieldType,
  hasOptions,
  organizations,
} from '../database/schema/index.js';
import { inUse } from '../documents/document-in-use.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import type { Sight } from '../sight/sight.js';
import { SightService } from '../sight/sight.service.js';
import { everyFilledField, optionDocumentCount } from './field-values.js';
import { fieldNotFound, isFieldId } from './field-not-found.js';
import { movedOrder } from './moved-order.js';
import {
  allowMultipleUserOnly,
  type CreateFieldInput,
  type Field,
  type FieldList,
  type FieldOption,
  type UpdateFieldInput,
} from './fields.schemas.js';

/** A field as read from the database, with its options (none for a type without them). */
interface FieldRow {
  id: string;
  name: string;
  type: FieldType;
  allowMultiple: boolean;
  documentCount: number;
  options: FieldOption[];
}

/**
 * The field as answered: only a user field carries `allowMultiple`, and only a select or
 * multi-select field its options.
 */
const toField = ({ allowMultiple, options, ...row }: FieldRow): Field => {
  if (row.type === 'user') return { ...row, type: row.type, allowMultiple };
  if (hasOptions(row.type)) return { ...row, type: row.type, options };
  return { ...row, type: row.type };
};

/** The `409` for a name another field has: carrying that field, unless it went away meanwhile. */
const fieldNameTaken = (name: string, existing: Field | undefined) =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'field_name_taken',
    `A field named '${existing?.name ?? name}' already exists.`,
    { members: existing && { field: existing } },
  );

/** The `409` for a user field that can't go back to one user while documents hold several. */
const fieldHasMultipleUsers = (name: string, documentCount: number) =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'field_has_multiple_people',
    `${documentCount === 1 ? '1 document has' : `${String(documentCount)} documents have`} more than one person in ${name}. Leave one on each first.`,
    { members: { documentCount } },
  );

/** The `400` for `allowMultiple` sent for a field that is not a user field. */
const allowMultipleRefused = () =>
  validationFailed([{ field: 'allowMultiple', message: allowMultipleUserOnly }]);

/** How many documents, trashed ones too, hold more than one user in field `id`. */
async function documentsWithMultipleUsers(tx: Transaction, id: string): Promise<number> {
  const several = tx
    .select({ documentId: documentUserValues.documentId })
    .from(documentUserValues)
    .where(eq(documentUserValues.fieldId, id))
    .groupBy(documentUserValues.documentId)
    .having(gt(count(), 1))
    .as('several');
  const [counted] = await tx.select({ count: countDistinct(several.documentId) }).from(several);
  return counted?.count ?? 0;
}

const tooManyFields = () =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'too_many_fields',
    `An organization can have at most ${String(organizationFieldsMax)} fields.`,
  );

/**
 * How many documents in use (not in the trash) that `sight` sees have a value for the field, of
 * whatever type. The field is matched where only the values are in scope: in a query on `fields`
 * alone its id comes out unqualified, and would name the document's id beside a join on `documents`.
 */
const documentCount = (sight: Sight) => sql<number>`(
  select count(*)::int
  from ${everyFilledField} as valued
  where valued.field_id = ${fields.id}
    and exists (select from ${documents}
                where ${documents.id} = valued.document_id and ${inUse(sight)})
)`;

/**
 * The field's options in its order, as a JSON array of `{ id, name, color, documentCount }`, each
 * counting the documents in use that `sight` sees with it chosen. The field is named in full: its
 * id alone would name the option's.
 */
const options = (sight: Sight) => sql<FieldOption[]>`coalesce(
  (select json_agg(json_build_object('id', listed.id, 'name', listed.name, 'color', listed.color,
                                     'documentCount', ${optionDocumentCount(sql`listed.id`, sight)})
                   order by listed.position, listed.id)
   from ${fieldOptions} as listed
   where listed.field_id = "fields"."id"),
  '[]'::json)`;

/**
 * The organization's fields with how many documents in use that `sight` sees have a value for
 * each, in its order.
 */
function selectFields(db: Queryable, organizationId: string, sight: Sight) {
  return db
    .select({
      id: fields.id,
      name: fields.name,
      type: fields.type,
      allowMultiple: fields.allowMultiple,
      documentCount: documentCount(sight),
      options: options(sight),
    })
    .from(fields)
    .where(eq(fields.organizationId, organizationId))
    .orderBy(asc(fields.position), asc(fields.id))
    .$dynamic();
}

/**
 * The organization's field named `name` ignoring upper and lower case, leaving out the field
 * `except`, if there is one, counting what `sight` sees.
 */
async function fieldNamed(
  tx: Transaction,
  organizationId: string,
  sight: Sight,
  name: string,
  except?: string,
): Promise<Field | undefined> {
  const [row] = await selectFields(tx, organizationId, sight).where(
    and(
      eq(fields.organizationId, organizationId),
      except === undefined ? undefined : ne(fields.id, except),
      eq(sql`lower(${fields.name})`, sql`lower(${name})`),
    ),
  );
  return row && toField(row);
}

/**
 * Holds the organization's row until the transaction ends, so changes to its fields that must see
 * each other (the cap, names, positions) run one after another.
 */
async function lockOrganization(tx: Transaction, organizationId: string): Promise<void> {
  await tx
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .for('no key update');
}

/**
 * The organization's fields (see the ADR on field values living in one table per type). One field
 * per name ignoring case is the database's to decide (its unique index); creating holds the
 * organization's row, so creates at once can neither pass the cap nor share a position, and so does
 * changing a field, so moves at once can't leave two fields in one place.
 */
@Injectable()
export class FieldsService {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    private readonly audit: AuditRecorder,
    private readonly sight: SightService,
  ) {}

  /**
   * Every field of the organization, in its order, for everyone; each counts only the documents
   * the person can see.
   */
  async list(signedIn: SignedInContext): Promise<FieldList> {
    const { organizationId } = signedIn.membership;
    const rows = await selectFields(
      this.database.db,
      organizationId,
      await this.sight.of(signedIn),
    );
    return { items: rows.map(toField), nextCursor: null };
  }

  /**
   * Creates a field at the end of the organization's order, recording `field.created` with its
   * type (and `allowMultiple` for a user field). A name another field has, ignoring case, answers
   * `409 field_name_taken` carrying that field; a field past the cap answers `409 too_many_fields`.
   */
  async create(signedIn: SignedInContext, input: CreateFieldInput): Promise<Field> {
    const { organizationId } = signedIn.membership;
    return this.database.db.transaction(async (tx) => {
      await lockOrganization(tx, organizationId);
      const [taken] = await tx
        .select({
          count: count(),
          last: sql<number>`coalesce(max(${fields.position}), 0)::int`,
        })
        .from(fields)
        .where(eq(fields.organizationId, organizationId));
      if ((taken?.count ?? 0) >= organizationFieldsMax) throw tooManyFields();
      const now = this.clock.now();
      const [created] = await tx
        .insert(fields)
        .values({
          organizationId,
          name: input.name,
          type: input.type,
          allowMultiple: input.allowMultiple ?? false,
          position: (taken?.last ?? 0) + 1,
          createdBy: signedIn.user.id,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .returning({
          id: fields.id,
          name: fields.name,
          type: fields.type,
          allowMultiple: fields.allowMultiple,
        });
      if (!created) {
        const sight = await this.sight.of(signedIn, tx);
        throw fieldNameTaken(input.name, await fieldNamed(tx, organizationId, sight, input.name));
      }
      const { type, allowMultiple } = created;
      await this.audit.record(tx, signedIn, {
        activity: 'field.created',
        subject: { kind: 'field', id: created.id, name: created.name },
        details: type === 'user' ? { type, allowMultiple } : { type },
        event: {},
      });
      return toField({ ...created, documentCount: 0, options: [] });
    });
  }

  /**
   * Renames, moves and/or sets `allowMultiple` on one of the organization's fields and answers it;
   * every value is kept and no document changes. `allowMultiple` on a field that is not a user field
   * answers `400` at `allowMultiple`; turning it off while any document, trashed ones too, holds more
   * than one user in the field answers `409 field_has_multiple_people` with their count. Either
   * refusal changes nothing. Renaming onto another field's name ignoring case answers `409
   * field_name_taken` carrying that field; changing only the case of its own name is fine. `before`
   * puts it directly above that field, or at the end when `null`. A malformed, unknown or another
   * organization's id, as the field or as `before`, answers `404 field_not_found`. A real change
   * records `field.edited` with each changed setting's `from` and `to` (its name, its place in the
   * order counting from 1, `allowMultiple`); one that changes nothing records nothing.
   */
  async update(signedIn: SignedInContext, id: string, change: UpdateFieldInput): Promise<Field> {
    const { organizationId } = signedIn.membership;
    const { name, before, allowMultiple } = change;
    if (!isFieldId(id) || (typeof before === 'string' && !isFieldId(before))) {
      throw fieldNotFound();
    }
    const ours = and(eq(fields.organizationId, organizationId), eq(fields.id, id));
    return this.database.db.transaction(async (tx) => {
      await lockOrganization(tx, organizationId);
      const sight = await this.sight.of(signedIn, tx);
      const order = (
        await tx
          .select({ id: fields.id })
          .from(fields)
          .where(eq(fields.organizationId, organizationId))
          .orderBy(asc(fields.position), asc(fields.id))
      ).map((row) => row.id);
      if (!order.includes(id) || (typeof before === 'string' && !order.includes(before))) {
        throw fieldNotFound();
      }
      const current = tx
        .select({ type: fields.type, name: fields.name, allowMultiple: fields.allowMultiple })
        .from(fields)
        .where(ours)
        .$dynamic();
      // Changing allowMultiple waits for values being saved in the field, and holds off new ones
      // until this ends, so the count below can't miss a second user added meanwhile.
      const [was] = await (allowMultiple === undefined ? current : current.for('update'));
      if (!was) throw fieldNotFound();
      if (allowMultiple !== undefined) {
        if (was.type !== 'user') throw allowMultipleRefused();
        if (!allowMultiple) {
          const several = await documentsWithMultipleUsers(tx, id);
          if (several > 0) throw fieldHasMultipleUsers(was.name, several);
        }
      }
      if (name !== undefined) {
        const taken = await fieldNamed(tx, organizationId, sight, name, id);
        if (taken) throw fieldNameTaken(name, taken);
      }
      const ids = before === undefined ? order : movedOrder(order, id, before);
      const changed = changedValues(
        { name: was.name, place: order.indexOf(id) + 1, allowMultiple: was.allowMultiple },
        { name, place: ids.indexOf(id) + 1, allowMultiple },
      );
      if (changed.name || changed.allowMultiple) {
        await tx
          .update(fields)
          .set({
            name: changed.name?.to,
            allowMultiple: changed.allowMultiple?.to,
            updatedAt: this.clock.now(),
          })
          .where(ours);
      }
      if (changed.place) {
        await tx.execute(sql`
          update ${fields} set position = placed.position
          from unnest(${`{${ids.join(',')}}`}::uuid[]) with ordinality as placed(id, position)
          where ${fields.id} = placed.id and ${fields.position} <> placed.position`);
      }
      const [field] = await selectFields(tx, organizationId, sight).where(ours);
      if (!field) throw fieldNotFound();
      if (Object.keys(changed).length > 0) {
        await this.audit.record(tx, signedIn, {
          activity: 'field.edited',
          subject: { kind: 'field', id, name: field.name },
          details: changed,
          event: { changes: changed },
        });
      }
      return toField(field);
    });
  }

  /**
   * Deletes one of the organization's fields for good; the database's cascades take its values off
   * every document, trashed ones too, and no document changes. It records `field.deleted` with the
   * field's type, starting one `option.deleted` per option it had (with the field's name and the
   * option's color, as removing that option alone records), each sending its own event, so a copy
   * of the options can be cleaned up without guessing. A malformed, unknown or another
   * organization's id answers `404 field_not_found`.
   */
  async delete(signedIn: SignedInContext, id: string): Promise<void> {
    if (!isFieldId(id)) throw fieldNotFound();
    const ours = and(
      eq(fields.id, id),
      eq(fields.organizationId, signedIn.membership.organizationId),
    );
    await this.database.db.transaction(async (tx) => {
      // Holding the field's row first, so an option added meanwhile can't go without its entry.
      const [held] = await tx.select({ id: fields.id }).from(fields).where(ours).for('update');
      if (!held) throw fieldNotFound();
      const options = await tx
        .select({ id: fieldOptions.id, name: fieldOptions.name, color: fieldOptions.color })
        .from(fieldOptions)
        .where(eq(fieldOptions.fieldId, id))
        .orderBy(asc(fieldOptions.position), asc(fieldOptions.id));
      const [deleted] = await tx
        .delete(fields)
        .where(ours)
        .returning({ name: fields.name, type: fields.type });
      if (!deleted) throw fieldNotFound();
      await this.audit.record(tx, signedIn, {
        activity: 'field.deleted',
        subject: { kind: 'field', id, name: deleted.name },
        details: { type: deleted.type },
        event: {},
        started: options.map((option): NewAuditEntry => ({
          activity: 'option.deleted',
          subject: { kind: 'option', id: option.id, name: option.name },
          details: { field: deleted.name, color: option.color },
          event: { fieldId: id },
        })),
      });
    });
  }
}

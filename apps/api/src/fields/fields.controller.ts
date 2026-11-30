import { Body, Controller, Delete, Get, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { organizationFieldsMax } from '@paperstack/limits';
import { Endpoint } from '../api-pattern/endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds, RespondsNoContent } from '../api-pattern/responds.js';
import { Records } from '../audit/records.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { FieldNotFoundResponse } from './field-not-found.js';
import { CreateFieldInput, Field, FieldList, UpdateFieldInput } from './fields.schemas.js';
import { FieldsService } from './fields.service.js';

/** The fields the caller's organization shares. */
@Controller('v1/fields')
export class FieldsController {
  constructor(private readonly fields: FieldsService) {}

  @Get()
  @Endpoint({
    id: 'listFields',
    summary: 'List fields',
    area: 'Fields',
    description:
      "Lists every field of the organization at once, in the organization's order, each with how many documents in use the caller can see have a value for it (every field is listed for everyone). `nextCursor` is always `null` for now.",
  })
  @Needs('documents.view')
  @Responds(FieldList)
  list(@SignedIn() signedIn: SignedInContext): Promise<FieldList> {
    return this.fields.list(signedIn);
  }

  @Post()
  @Endpoint({
    id: 'createField',
    summary: 'Create a field',
    area: 'Fields',
    description:
      "Creates a field at the end of the organization's order. Spaces in the name are trimmed and squeezed; the type is fixed once made. A user field takes `allowMultiple` (false when left out); no other type does.",
  })
  @Needs('fields.manage')
  @Records('field.created')
  @Responds(Field, HttpStatus.CREATED)
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description: `Another field of the organization has this name, ignoring case (field_name_taken; the problem carries it as \`field\`), or the organization already has ${String(organizationFieldsMax)} fields (too_many_fields)`,
    content: problemContent,
  })
  create(
    @SignedIn() signedIn: SignedInContext,
    @Body({ schema: CreateFieldInput }) input: CreateFieldInput,
  ): Promise<Field> {
    return this.fields.create(signedIn, input);
  }

  @Patch(':id')
  @Endpoint({
    id: 'updateField',
    summary: 'Change a field',
    area: 'Fields',
    description:
      "Renames, moves and/or changes `allowMultiple` on a field: send only what changes. Spaces in the name are trimmed and squeezed; changing only the case of its own name is fine. `before` puts the field directly above the field with that id, or at the end when `null`. `allowMultiple` is for user fields only: turning it on always passes; turning it off is refused while any document, trashed ones too, holds more than one user in the field. The type can't change. Every value is kept, and no document's updated time moves.",
  })
  @Needs('fields.manage')
  @Records('field.edited')
  @Responds(Field)
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'Another field of the organization has this name, ignoring case (field_name_taken; the problem carries it as `field`), or `allowMultiple` is turned off while documents hold more than one user in the field (field_has_multiple_people; the problem carries their number as `documentCount`)',
    content: problemContent,
  })
  @FieldNotFoundResponse()
  update(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
    @Body({ schema: UpdateFieldInput }) input: UpdateFieldInput,
  ): Promise<Field> {
    return this.fields.update(signedIn, id, input);
  }

  @Delete(':id')
  @Endpoint({
    id: 'deleteField',
    summary: 'Delete a field',
    area: 'Fields',
    description:
      'Deletes a field for good, with its options: its value comes off every document, including those in the trash. The documents themselves are left as they are, their updated time too. There is no undo.',
  })
  @Needs('fields.manage')
  @Records('field.deleted', 'option.deleted')
  @RespondsNoContent()
  @FieldNotFoundResponse()
  delete(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose, as for update: a malformed id answers 404 like an unknown one.
    @Param('id') id: string,
  ): Promise<void> {
    return this.fields.delete(signedIn, id);
  }
}

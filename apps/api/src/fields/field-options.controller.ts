import { Body, Controller, Delete, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { fieldOptionsMax } from '@paperstack/limits';
import { Endpoint } from '../api-pattern/endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds, RespondsNoContent } from '../api-pattern/responds.js';
import { Records } from '../audit/records.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { FieldNotFoundResponse } from './field-not-found.js';
import { FieldOptionsService } from './field-options.service.js';
import { CreateOptionInput, FieldOption, UpdateOptionInput } from './fields.schemas.js';

/** The options of the organization's select and multi-select fields. */
@Controller('v1/fields/:id/options')
export class FieldOptionsController {
  constructor(private readonly options: FieldOptionsService) {}

  @Post()
  @Endpoint({
    id: 'createFieldOption',
    summary: 'Create a field option',
    area: 'Fields',
    description:
      "Creates an option at the bottom of the field's order, with a random one of the 12 tag colors when none is sent. Spaces in the name are trimmed and squeezed.",
  })
  @Needs('fields.manage')
  @Records('option.created')
  @Responds(FieldOption, HttpStatus.CREATED)
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description:
      'A bad name or color (validation_failed), or a field of a type without options (field_has_no_options)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description: `Another option of the field has this name, ignoring case (option_name_taken; the problem carries it as \`option\`), or the field already has ${String(fieldOptionsMax)} options (too_many_options)`,
    content: problemContent,
  })
  @FieldNotFoundResponse()
  add(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') fieldId: string,
    @Body({ schema: CreateOptionInput }) input: CreateOptionInput,
  ): Promise<FieldOption> {
    return this.options.add(signedIn, fieldId, input);
  }

  @Patch(':optionId')
  @Endpoint({
    id: 'updateFieldOption',
    summary: 'Rename, recolor or move a field option',
    area: 'Fields',
    description:
      "Renames, recolors and/or moves an option: send only what changes. Spaces in the name are trimmed and squeezed; changing only the case of its own name is fine. `before` puts the option directly above the field's option with that id, or at the bottom when `null`. Documents hold options by id, so a new name shows on every document at once.",
  })
  @Needs('fields.manage')
  @Records('option.edited')
  @Responds(FieldOption)
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description:
      'A bad name or color (validation_failed), or a field of a type without options (field_has_no_options)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'Another option of the field has this name, ignoring case (option_name_taken; the problem carries it as `option`)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      "No such field in the caller's organization (field_not_found), or no such option of the field, as the option or as `before` (option_not_found), or a malformed id",
    content: problemContent,
  })
  update(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schemas on purpose, as for add: malformed ids answer 404 like unknown ones.
    @Param('id') fieldId: string,
    @Param('optionId') optionId: string,
    @Body({ schema: UpdateOptionInput }) input: UpdateOptionInput,
  ): Promise<FieldOption> {
    return this.options.update(signedIn, fieldId, optionId, input);
  }

  @Delete(':optionId')
  @Endpoint({
    id: 'deleteFieldOption',
    summary: 'Delete a field option',
    area: 'Fields',
    description:
      "Deletes an option for good: it comes off every document that has it, including those in the trash. A multi-select keeps its other options and a select is left empty; no document's updated time moves. There is no undo.",
  })
  @Needs('fields.manage')
  @Records('option.deleted')
  @RespondsNoContent()
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'A field of a type without options (field_has_no_options)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      "No such field in the caller's organization (field_not_found), or no such option of the field, also one already removed (option_not_found), or a malformed id",
    content: problemContent,
  })
  remove(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schemas on purpose, as for add: malformed ids answer 404 like unknown ones.
    @Param('id') fieldId: string,
    @Param('optionId') optionId: string,
  ): Promise<void> {
    return this.options.remove(signedIn, fieldId, optionId);
  }
}
